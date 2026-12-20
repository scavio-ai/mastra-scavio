/**
 * Every Scavio endpoint for Mastra, from the tool list bundled with the `scavio` package
 * (`client.tools`).
 *
 *   const agent = new Agent({ ..., tools: await createScavioAgentTools() });
 *   const agent = new Agent({ ..., tools: await createScavioPlatformTools(['costco', 'walmart']) });
 *
 * Searching and reading a tool's details are free; calling a tool bills that endpoint's credits.
 */
import { createTool } from '@mastra/core/tools';

import { getScavioClient } from './client.js';
import type { ScavioClient, ScavioClientOptions } from './client.js';
import { outputSchema } from './tool.js';

export interface CatalogToolsOptions extends ScavioClientOptions {
  /** An existing Scavio client to use instead of one built from `apiKey`. */
  client?: ScavioClient;
}

type Definition = { name: string; description: string; parameters: Record<string, unknown> };

/** Catalog name to tool key: prefixed so it cannot clash, hyphens made underscores. */
export function scavioToolName(name: string): string {
  return `scavio_${name.replaceAll('-', '_')}`;
}

function catalogTool(id: string, description: string, schema: Record<string, unknown>, run: (input: Record<string, unknown>) => Promise<Record<string, unknown>>) {
  return createTool({
    id,
    description,
    // Mastra 1.x takes a JSON Schema object as well as zod.
    inputSchema: schema as NonNullable<Parameters<typeof createTool>[0]['inputSchema']>,
    outputSchema,
    execute: async (input: unknown) => run(input && typeof input === 'object' ? (input as Record<string, unknown>) : {}),
  });
}

/**
 * search_tools, get_tool_details and call_tool: three tools that give an agent every Scavio
 * endpoint. The agent describes the data it needs, reads the inputs of the tool it picked and
 * calls it. Errors come back as `{ error }` for the model to read; an input the API refuses
 * returns the tool's schema and is not charged.
 */
export async function createScavioAgentTools(config: CatalogToolsOptions = {}) {
  const client = config.client ?? getScavioClient(config);
  const specs = (await client.tools.agentTools('json_schema')) as Definition[];
  return Object.fromEntries(
    specs.map(spec => [spec.name, catalogTool(spec.name, spec.description, spec.parameters, input => client.tools.runAgentTool(spec.name, input))]),
  );
}

/**
 * Every endpoint of the named platforms as its own tool, e.g. `['costco', 'walmart']`. Keys are
 * `scavio_<platform>_<endpoint>` (`scavio_costco_gas`); descriptions state the credit cost and the
 * input schema is the endpoint's own JSON Schema. Keep the list short: each tool's definition is
 * sent to the model on every turn.
 */
export async function createScavioPlatformTools(platforms: string | readonly string[], config: CatalogToolsOptions = {}) {
  const client = config.client ?? getScavioClient(config);
  const defs = (await client.tools.definitions({ platforms, format: 'json_schema' })) as Definition[];
  return Object.fromEntries(
    defs.map(d => [
      scavioToolName(d.name),
      catalogTool(scavioToolName(d.name), d.description, d.parameters, async input => {
        try {
          return await client.tools.call(d.name, input);
        } catch (err) {
          return { error: err instanceof Error ? err.message : String(err) };
        }
      }),
    ]),
  );
}
