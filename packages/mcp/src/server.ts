#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { datasetUrlsFromEnv, openDataset } from './duckdb';
import { ALL_TOOLS } from './tools';

/**
 * Chester County MCP server, stdio transport.
 *
 * Add to an MCP client configuration:
 *
 * ```json
 * {
 *   "mcpServers": {
 *     "oracle-chester": {
 *       "command": "npx",
 *       "args": ["tsx", "packages/mcp/src/server.ts"]
 *     }
 *   }
 * }
 * ```
 *
 * No environment is required: the server reads the published dataset over HTTP, so it works on a
 * fresh clone with no ingestion and no credentials. Set `ORACLE_DATASET_BASE` to a local
 * `data/query-tables/chester` directory to query a pipeline run instead, or to an IPFS gateway
 * path to read the content-addressed copy.
 */

const urls = datasetUrlsFromEnv();
const dataset = await openDataset(urls);

const server = new McpServer({
  name: 'oracle-chester-county',
  version: '0.1.0',
});

for (const tool of ALL_TOOLS) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
    },
    async (input: unknown) => {
      try {
        const result = await tool.run(input, dataset.execute);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
      } catch (error) {
        // Surface the failure to the caller rather than throwing: an agent can correct a bad
        // query if it is told what was wrong, but a transport-level error just ends the turn.
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: error instanceof Error ? error.message : String(error),
            },
          ],
        };
      }
    },
  );
}

// stdout carries the MCP protocol; anything else written there corrupts the stream.
process.stderr.write(
  `oracle-chester MCP ready — ${ALL_TOOLS.length} tools over ${urls.propertyTable}\n`,
);

await server.connect(new StdioServerTransport());

const shutdown = () => {
  dataset.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
