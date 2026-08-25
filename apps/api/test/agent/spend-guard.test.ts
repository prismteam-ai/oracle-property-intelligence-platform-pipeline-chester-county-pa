import type * as LibDynamoDb from '@aws-sdk/lib-dynamodb';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn<(command: unknown) => Promise<Record<string, unknown>>>();

// Mocked at the document-client layer so the test sees the command the guard actually builds,
// rather than a hand-rolled interface that could drift from it.
vi.mock('@aws-sdk/lib-dynamodb', async (importOriginal) => {
  const actual = await importOriginal<typeof LibDynamoDb>();
  return { ...actual, DynamoDBDocumentClient: { from: () => ({ send }) } };
});

const { reserveCall } = await import('../../src/agent/spend-guard');

/**
 * The daily ceiling on model calls.
 *
 * The agent endpoint is deliberately unauthenticated, so this counter is the only thing between a
 * public URL and an unbounded bill. Two properties matter and both fail quietly if broken: the
 * increment has to be atomic, and the reservation has to happen before the model is called rather
 * than after. A read-then-write would pass any test that ran one request at a time and overspend
 * only under concurrency — which is exactly when it matters — so the shape of the command is
 * asserted here, not just its result.
 */

const commandInput = (): Record<string, unknown> => {
  // Asserted rather than optional-chained: if the command was never sent, the failure should say
  // that, not throw a TypeError from reading `.input` of undefined three lines later.
  const [call] = send.mock.calls;
  if (call === undefined) throw new Error('expected an UpdateCommand to have been sent');
  return (call[0] as { input: Record<string, unknown> }).input;
};

describe('reserveCall', () => {
  beforeEach(() => {
    send.mockReset();
  });

  it('allows a call while the day still has room', async () => {
    send.mockResolvedValue({ Attributes: { calls: 7 } });

    await expect(reserveCall('spend-table', 200)).resolves.toEqual({
      allowed: true,
      used: 7,
      limit: 200,
    });
  });

  it('allows the call that lands exactly on the limit', async () => {
    // The reservation is the call being made, so using the last slot must succeed rather than
    // spending it and refusing.
    send.mockResolvedValue({ Attributes: { calls: 200 } });

    await expect(reserveCall('spend-table', 200)).resolves.toMatchObject({ allowed: true });
  });

  it('refuses the one after it', async () => {
    send.mockResolvedValue({ Attributes: { calls: 201 } });

    await expect(reserveCall('spend-table', 200)).resolves.toMatchObject({
      allowed: false,
      used: 201,
    });
  });

  it('increments atomically instead of reading then writing', async () => {
    // The property that only breaks under concurrency. Two Lambdas reading the same value would
    // both see room and both spend; `ADD` makes the increment the database's problem.
    send.mockResolvedValue({ Attributes: { calls: 1 } });
    await reserveCall('spend-table', 200);

    expect(commandInput()['UpdateExpression']).toMatch(/^ADD calls :one/);
    expect(commandInput()['ReturnValues']).toBe('UPDATED_NEW');
  });

  it('counts per day, so yesterday cannot exhaust today', async () => {
    send.mockResolvedValue({ Attributes: { calls: 1 } });
    await reserveCall('spend-table', 200);

    const key = commandInput()['Key'] as { pk: string };
    expect(key.pk).toMatch(/^agent-calls#\d{4}-\d{2}-\d{2}$/);
  });

  it('sets a TTL so old counters expire without a cleanup job', async () => {
    send.mockResolvedValue({ Attributes: { calls: 1 } });
    await reserveCall('spend-table', 200);

    const values = commandInput()['ExpressionAttributeValues'] as Record<string, number>;
    const ttl = values[':ttl'] ?? 0;
    expect(ttl).toBeGreaterThan(Date.now() / 1000);
  });

  it('treats a missing counter as zero rather than NaN', async () => {
    // A malformed response must not produce `NaN <= limit`, which is false — that would refuse
    // every call and take the agent down instead of letting it through.
    send.mockResolvedValue({});

    await expect(reserveCall('spend-table', 200)).resolves.toMatchObject({
      allowed: true,
      used: 0,
    });
  });
});
