# Explorer PRD

What the pipeline explorer must **do**, and how the UI is grouped so a visitor can finish the README demo without thinking.

Sources: [README.md](../README.md), [mission.md](./mission.md). Visual design is a later pass. CRM UI, sales map-pin interaction, and owner outreach stay out of scope.

---

## 1. Job

**Who:** An evaluator on a public URL, and an Oracle operator on the same screens.

**When:** Standing up or re-proving a county for roofing lead intelligence.

**Job:** See that data was ingested, refreshed, published, and queryable with Oracle-hosted compute off — so the CRM and agents can hire aging-roof and long-open-permit answers.

**Not the job:** Knocking doors, saving leads, or browsing parcels for their own sake.

**Emotional requirement:** Coverage, missing fields, unpublished sources, and idle compute are visible **before** any table looks successful. Unpublished is not an empty lead list. NULL is not a blank cell.

---

## 2. Functions the UI must support

These are the jobs of the interface, mapped from README acceptance criteria.

### Prove ingest

- Show the latest pipeline run: sources, county coverage (Chester vs Montgomery / Delaware / Bucks fallback), record counts, timestamps, documented limitations.
- Show that ingest is ongoing: at least two windows, with **deltas** (new / changed / unchanged), not a single bulk load.
- Show totals **by source**: property, permit (roofing emphasis), ownership, contractor, BBB where public, business, coordinates — each with collection timestamp and provenance.
- Name the county each source actually covers. Never label fallback rows as Chester.

### Prove the idle path

- Show IPFS / IPNS references (content identifiers) for published artifacts.
- Confirm query runs in the browser (DuckDB) against those files — no always-on Oracle database as the demo path.
- Show compute state: idle / database paused after publish.

### Answer roofing questions (one radius job)

Defaults for the scored walk: **West Chester, PA**, **5 miles**, roof age **15 years**, ownership **10 years**. A 5-mile West Chester radius does not include Coatesville; say so.

| Question | UI must |
|---|---|
| Properties in a radius | Center (named place) + radius in miles; coordinates are how the query runs, not how the visitor thinks |
| Roofs older than 15 years | Filter + results with **roof-age basis** on Montgomery (`YEAR_BUILT` construction-year proxy). Chester: filter shows **n/a** — do not invent a year |
| Open roofing permits | On Chester: **live** filters (`open permits`, `open ≥ 5y`) join published permit Parquet; status, open duration, source class; **0 roofing-classified** today; contractor/BBB not on rows |
| Ownership longer than 10 years | **Unavailable** on Chester (`n/a` — owner/sale omitted on purpose on published table) |
| Regional / out-of-area owners | **Unavailable** on Chester (`n/a` — same omission) |
| Source-backed answers | Provenance on every row (source system, timestamp, artifact pointer) |

When a source is unpublished or a field is NULL by design, the control and the result cell stay visible and named. Do not hide the question.

### Prove agents can ask the same questions

- Show an MCP-ready contract: county key, tools, same data model the CRM would use.
- Surface the two README agent prompts and which tools answer them.
- **Application maps** JSON (copyable) for `@elephant-xyz/mcp` in Cursor / Donphan.
- **Runnable browser demo:** `listPublishedCounties`, `getOracleDatasetInfo`, `findPropertiesInArea`, `queryPermits`, plus `queryPlaces` unpublished refusal — same Parquet as Query, not a second data model.
- The production agent (IDE / Donphan) is outside this UI. This surface does not chat.

---

## 3. Information architecture

The README demo is eight presenter beats. Visitors will not hold eight destinations. Group by **three questions**:

```
Is the county on the query plane?     →  Data Source
Can I ask the roofing questions?      →  Query
Can an agent ask them on the same model? →  MCP
```

County scope lives **above** the three views. Changing county re-scopes all three. It is not a fourth place.

```mermaid
flowchart TB
  subgraph shell [Always visible]
    Brand[Product identity]
    County[County scope]
    Tabs[Data Source · Query · MCP]
  end

  subgraph ds [Data Source]
    Stats[Coverage summary]
    Runs[Run history]
    Coverage[Records by source]
    Geo[Geography limits]
    Artifacts[IPFS artifacts]
  end

  subgraph q [Query]
    Limits[What this query cannot score]
    Form[Center · radius · filters · run]
    Out[Results + what was scored]
  end

  subgraph m [MCP]
    Prompts[Agent prompts from the transcript]
    Tools[Tool catalogue]
  end

  Tabs --> ds
  Tabs --> q
  Tabs --> m
```

| View | Owns | Why they stay together |
|---|---|---|
| **Data Source** | Run summary, records by source, IPFS artifacts | One answer: what ran, what landed, where files live when the database is off |
| **Query** | DuckDB layer + all roofing questions | One radius job. Splitting “roofs” and “permits” into pages would fake two complete products |
| **MCP** | Agent prompts + tool contract | Same questions, different door — not a second query form |

**Walk order vs README beat order.** Show artifacts on Data Source *before* Query. Files exist, then you query them. The presenter follows the tabs.

**Do not add:** a stepper, a fourth tab for IPFS, a sales map product, or an in-app agent.

---

## 4. Hierarchy

Top of the viewport: who this is, which county, which question. Then the **primary proof** of that view. Then detail. Then notes.

### 4.1 Shell

1. Skip link to the current view
2. Product mark + name: **Oracle pipeline explorer**
3. **County control** — Chester primary; Montgomery, Delaware, Bucks listed as fallbacks with that role
4. **Tabs** — Data Source · Query · MCP (one panel at a time)

County is a **scope control**, not navigation. Fallback counties must not display Chester rows.

### 4.2 Data Source — *What was ingested*

Lead with “did it run,” not with file links.

| Order | Region | Function |
|---|---|---|
| 1 | **Summary stats** | Folios, municipalities covered vs county total, ingest window count (≥2), **compute = idle / database paused** |
| 2 | Title + lede | Primary county, not-full-county if true, queries against public files |
| 3 | **Run history** | Run id, kind (pilot / incremental), finished time, **per-run deltas**, limits |
| 4 | **Records by source** | One row per README source; county; status; counts; limitation; collection timestamp; provenance |
| 5 | **Geography note** | Named coverage; fallbacks never merged; West Chester 5-mile radius ≠ Coatesville |
| 6 | **IPFS artifacts** | Name + CID / IPNS link, or Unpublished — unpublished names are not links |

**Focal moment:** stats + first incremental run. That is the “not a one-shot” proof.

### 4.3 Query — *Ask the roofing questions*

Limits before the form. A control that looks applied must actually filter.

| Order | Region | Function |
|---|---|---|
| 1 | **Limits callout** | Which transcript questions cannot be scored on published data, and which still can |
| 2 | Title + lede | Demo defaults and the Coatesville radius caveat |
| 3 | **Workspace** | Kind (DuckDB · public IPNS) → center → radius → filters → Run |
| 4 | Idle **or** results | Count, table, scored vs not scored, next step → MCP |

**Center, in visitor order (not engineer order):**

1. Named place (municipality / city) — primary
2. Optional schematic picker to set a point — not a CRM pin-drop product
3. Coordinates — the query input, shown as confirmation / advanced, not the first fields

**Filters**

| Filter | Control | Default (Chester) |
|---|---|---|
| Roofs ≥ 15 years | **Unavailable** on Chester (`n/a` — no year-built). **Live** on Montgomery when county is switched | Off on Chester; on when Montgomery selected |
| Open permits / open ≥ 5y | **Live** on Chester (permit Parquet published). **Unavailable** on Montgomery | Off |
| Ownership ≥ 10 years | **Unavailable** (`n/a` — omitted on purpose) | n/a |
| Out-of-area / regional owner | **Unavailable** (`n/a`) | n/a |

Chester **Run query** joins parcels in radius to the published permit table: banner (`Chester permit records in radius: … · roofing-classified: …`) and a permit results table (status, source class, open duration). Montgomery results do not reference Chester permits.

### 4.4 MCP — *Same questions, agent door*

| Order | Region | Function |
|---|---|---|
| 1 | Title + job line | Browser **Run** demo vs `@elephant-xyz/mcp` in Cursor — same published files, not the ingest database |
| 2 | **Application maps** | Copyable JSON (`PROPERTY_QUERY_TABLE_MAP`, `PERMIT_QUERY_TABLE_MAP`, …) for MCP server env |
| 3 | **Sample prompts** | The two README agent asks, mapped to tools, with honest expected results |
| 4 | Tool groups + **Run** | Properties → Permits → Places (unpublished) → Coverage; four runnable tools + `queryPlaces` refusal |

Chapter deep links: `#/mcp` (examples), `#/mcp/properties`, `#/mcp/permits`, `#/mcp/places`, `#/mcp/coverage`.

No second query form on this view.

---

## 5. Components

UX roles for later UI design. Do not invent a second component that does the same job.

### Shell

| Component | Does |
|---|---|
| **AppShell** | Skip link, header, one view, footer |
| **ProductMark** + **Wordmark** | Identity |
| **CountyPicker** | Trigger (name + FIPS) + dialog (primary vs fallback) |
| **TabNav** | Data Source / Query / MCP |

### Data Source

| Component | Does |
|---|---|
| **StatStrip** | Four numbers including idle compute |
| **PageTitle** / **PageLede** | View orientation |
| **RunHistoryTable** | Windows, timestamps, deltas, limits |
| **SourceCoverageTable** | README sources, including skipped ones (e.g. Sunbiz in Pennsylvania) |
| **GeographyCallout** | Coverage honesty |
| **ArtifactList** | Published links vs unpublished chips |

### Query

| Component | Does |
|---|---|
| **LimitsCallout** | Blocked questions + what to score instead |
| **QueryWorkspace** | Form + idle + output in one surface |
| **QueryKindLabel** | DuckDB on public IPNS — idle path in the query itself |
| **CenterPicker** | Place typeahead + optional map + coordinate readout (one source of truth) |
| **RadiusField** | Miles, default 5 |
| **FilterSet** | **LiveFilter** and **UnavailableFilter** only — no disabled-and-checked boxes |
| **RunQueryButton** | Primary action |
| **QueryHowToDialog** | “How to query” — county-specific steps |
| **QueryIdleHint** | Before first run |
| **QueryOutputSkeleton** + **DuckDbLoadingNote** | Visible “Loading DuckDB… ~20s” + table skeleton while wasm/IPFS load |
| **ResultSummary** | Count + permit banner on Chester (`roofing-classified`, open/issued) |
| **ResultTable** | Column contract below |
| **PermitResultsTable** | Chester only — joined permit rows (status, source class, duration) |
| **ResultNarration** | What changed, what now (MCP) |
| **WrongCountyEmpty** | Fallback county: no primary-county rows |

### MCP

| Component | Does |
|---|---|
| **McpJobLede** | Browser demo vs IDE MCP server |
| **McpMapsBlock** | Application maps JSON + copy |
| **SamplePromptList** | Transcript prompts → tools → honest expected result |
| **ToolGroup** / **ToolEntry** / **McpRunButton** | Name, description, **Run** (browser demo), JSON result |
| **McpToolLoadingNote** | Same DuckDB/IPFS loading copy while a tool runs |

### Shared

| Component | Does |
|---|---|
| **StatusChip** | Locked words: Published, Unpublished, Skipped, Idle, NULL by design, Fallback |
| **ProvenanceTag** | Source / time / artifact on captions and rows |
| **DataTable** | Caption; stack to labeled pairs on small screens |
| **Dialog** | County picker, optional map picker |
| **Button** / **Input** | Run, apply, close; text and number |
| **Callout** | Info (geography), limit (blocked questions), error (recoverable) |
| **Skeleton** | Same layout while files or query load |
| **EmptyState** | Distinct copy: unpublished vs no matches vs wrong county |

### Result columns

Show every README question as a column even when the cell cannot be filled.

| Column | If data exists | If not |
|---|---|---|
| Property / coords | Address, folio, distance, lat/lng | — |
| Provenance | Source + artifact | Always required |
| Roof age | Years + basis | Not scored + NULL / missing basis |
| Open permits | Status, duration open | Unpublished or none on this parcel (those are different) |
| Contractor | Name | Unpublished or not on row |
| BBB | Score when public | Not public — never invented |
| Ownership | Tenure / last sale | Unknown |
| Owner location | In-area vs regional / out-of-area | Unknown |

---

## 6. Demo walk → UI

| Presenter says | View | Components |
|---|---|---|
| Open the pipeline run summary | Data Source | StatStrip + RunHistoryTable |
| Totals by source | Data Source | SourceCoverageTable |
| Show IPFS artifacts | Data Source | ArtifactList |
| Open the DuckDB query layer | Query | QueryKindLabel + RunQueryButton |
| Roofs older than 15 years in a radius | Query | Roof filter + Roof age column + ResultTable |
| Long-open roofing permits + contractor / BBB | Query | Permit filters + **PermitResultsTable** + Permits column (Chester join); contractor/BBB **n/a** |
| Same questions through the agent | MCP | SamplePromptList + **Run** on `findPropertiesInArea`, `queryPermits`, `getOracleDatasetInfo` |
| System is MCP-ready | MCP | McpMapsBlock + tool groups + county key |

---

## 7. States

| State | Behavior |
|---|---|
| Loading | Skeletons in place + **visible DuckDB/IPFS loading message** (~20s cold start); not a blank page |
| Published with limits | Chips + limitation text on the same row |
| Unpublished | Chip; no invented rows |
| NULL by design | Chip + reason; not “coming when we republish” if the source will never have it |
| Skipped | Row stays (e.g. Sunbiz: not a Pennsylvania source) |
| No query matches | “No parcels in this radius on published files” ≠ unpublished permits |
| Query / fetch error | Recoverable; not styled as unpublished |
| Fallback county | Fallback chip; no Chester rows |
| Query, first visit | Limits + idle hint |
| Query, after Run | Count, table, scored vs not, next step |

---

## 8. Copy rules

- After Run, answer **what changed** and **what now**.
- Unpublished ≠ zero matches. Missing basis ≠ age zero.
- Only the locked StatusChip words.
- Do not claim full-county coverage when it is a pilot or partial publish.
- Do not fill year-built, close dates, BBB, or Chester labels on fallback rows.

---

## 9. Out of scope

- Roofing CRM UI, sales map-pin / GPS interaction design, lead save, owner messaging.
- In-app chat agent or RAG over parcels.
- A second ingest engine in this explorer.
- Visual world (type, color, craft) — later UI design against this structure.
