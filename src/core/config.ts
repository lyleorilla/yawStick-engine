import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export type StickmanConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export const DEFAULT_CONFIG: StickmanConfig = {
  baseUrl: 'http://localhost:3001/v1',
  apiKey: '',
  model: 'auto',
};

export function configPath(workspace: string): string {
  return path.join(workspace, 'config.json');
}

export function readConfig(workspace: string): StickmanConfig {
  const p = configPath(workspace);
  if (!existsSync(p)) return { ...DEFAULT_CONFIG };
  const raw = JSON.parse(readFileSync(p, 'utf8')) as Partial<StickmanConfig>;
  const baseUrl = typeof raw.baseUrl === 'string' && /^https?:\/\//.test(raw.baseUrl) ? raw.baseUrl : DEFAULT_CONFIG.baseUrl;
  const model = typeof raw.model === 'string' && raw.model.trim() !== '' ? raw.model : DEFAULT_CONFIG.model;
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey : '';
  return { baseUrl, model, apiKey };
}

export function writeConfig(workspace: string, cfg: StickmanConfig): void {
  if (!/^https?:\/\//.test(cfg.baseUrl)) throw new Error(`baseUrl must be an http(s) URL: ${cfg.baseUrl}`);
  writeFileSync(configPath(workspace), JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 });
  chmodSync(configPath(workspace), 0o600);
}
