import { readdir, stat } from 'fs/promises';
import { join, resolve } from 'path';
import { homedir } from 'os';

const PROJECTS_DIR = join(homedir(), '.claude', 'projects');

async function getFileStat(filePath) {
  try {
    const s = await stat(filePath);
    return { path: filePath, mtime: s.mtimeMs, size: s.size };
  } catch {
    return null;
  }
}

async function collectJsonlFiles(dir) {
  const results = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectJsonlFiles(full);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      const info = await getFileStat(full);
      if (info) results.push(info);
    }
  }
  return results;
}

export async function findAllSessions() {
  const files = await collectJsonlFiles(PROJECTS_DIR);
  files.sort((a, b) => b.mtime - a.mtime);
  return files;
}

export async function findMostRecent() {
  const files = await findAllSessions();
  return files[0] ?? null;
}

export async function findToday() {
  const files = await findAllSessions();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  return files.filter(f => f.mtime >= startOfDay.getTime());
}

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

export function formatDate(mtime) {
  return new Date(mtime).toLocaleString();
}
