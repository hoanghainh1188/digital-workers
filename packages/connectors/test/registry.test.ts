import { describe, expect, it } from 'vitest';
import {
  actionByKey,
  CONNECTOR_ACTIONS,
  CONNECTORS,
  catalogActions,
  connectorTool,
  grantLevels,
  workerActions,
  workerConnectorTools,
} from '../src/index.ts';

describe('connector framework (task 3.1)', () => {
  it('every tool is declared like an MCP tool plus level and data label', () => {
    for (const connector of CONNECTORS) {
      for (const tool of connector.tools) {
        expect(tool.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
        expect(tool.description.length).toBeGreaterThan(10);
        expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
        expect(['read', 'draft', 'write']).toContain(tool.level);
        expect(['group', 'private']).toContain(tool.visibility);
        // Writing tools are actions; reading tools never are (0.2 #191).
        expect(Boolean(tool.action)).toBe(tool.level !== 'read');
      }
    }
  });

  it('tool names are unique across connectors', () => {
    const names = CONNECTORS.flatMap((connector) => connector.tools.map((tool) => tool.name));
    expect(new Set(names).size).toBe(names.length);
  });

  it('puts draft / write tools in the approval catalog with the right risk', () => {
    const risks = Object.fromEntries(CONNECTOR_ACTIONS.map((action) => [action.key, action.risk]));
    expect(risks).toEqual({
      'google_sheets.sheets_draft_append_rows': 'normal',
      'google_sheets.sheets_draft_update_cells': 'normal',
      'google_sheets.sheets_append_rows': 'high',
      'google_sheets.sheets_update_cells': 'high',
    });
    expect(catalogActions({ demo: false }).map((a) => a.key)).not.toContain('demo.send');
    expect(catalogActions({ demo: true }).map((a) => a.key)).toContain('demo.send');
    expect(actionByKey('demo.send')?.toolName).toBe('demo_send');
    expect(actionByKey('google_sheets.sheets_update_cells')?.connector).toEqual({
      key: 'google_sheets',
      level: 'write',
      resourceParam: 'file',
    });
    expect(connectorTool('sheets_delete_file')).toBeNull();
  });

  it('builds the tool list from grants (read + draft: 4 tools, no write tools)', () => {
    const levels = grantLevels([
      { connectorKey: 'google_sheets', level: 'read' },
      { connectorKey: 'google_sheets', level: 'draft' },
    ]);
    expect(workerConnectorTools(levels).map((tool) => tool.name)).toEqual([
      'sheets_list_files',
      'sheets_read_range',
      'sheets_draft_append_rows',
      'sheets_draft_update_cells',
    ]);
    expect(workerActions({ demo: false }, levels).map((a) => a.toolName)).toEqual([
      'sheets_draft_append_rows',
      'sheets_draft_update_cells',
    ]);
    expect(workerConnectorTools(new Map())).toEqual([]);
  });
});
