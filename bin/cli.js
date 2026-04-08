#!/usr/bin/env node
import { writeFile, mkdir } from 'fs/promises';
import { join, resolve, dirname } from 'path';
import { tmpdir, homedir } from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { convertFile } from '../lib/converter.js';
import { findMostRecent, findAllSessions, findToday, formatSize, formatDate } from '../lib/finder.js';

const execFileAsync = promisify(execFile);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function die(msg) {
  console.error(`\x1b[31merror:\x1b[0m ${msg}`);
  process.exit(1);
}

function info(msg) {
  console.log(`\x1b[36m>\x1b[0m ${msg}`);
}

function success(msg) {
  console.log(`\x1b[32m✓\x1b[0m ${msg}`);
}

async function openFile(path) {
  try {
    await execFileAsync('open', [path]);
  } catch {
    info(`Open manually: file://${path}`);
  }
}

async function writeHTML(html, outputPath) {
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, html, 'utf8');
}

function tempOutputPath(sessionPath) {
  const name = sessionPath.split('/').pop().replace('.jsonl', '') + '.html';
  return join(tmpdir(), 'claude-replay', name);
}

// ─── Commands ─────────────────────────────────────────────────────────────────

async function cmdConvert(sessionPath, outputPath) {
  info(`Converting: ${sessionPath}`);
  const html = await convertFile(sessionPath);
  const dest = outputPath ?? tempOutputPath(sessionPath);
  await writeHTML(html, dest);
  success(`Saved to: ${dest}`);
  await openFile(dest);
}

async function cmdList() {
  const sessions = await findAllSessions();
  if (!sessions.length) {
    info('No sessions found in ~/.claude/projects/');
    return;
  }

  const MAX = 20;
  const shown = sessions.slice(0, MAX);
  console.log(`\n\x1b[1mRecent Claude Code Sessions\x1b[0m (${sessions.length} total)\n`);

  const col1w = shown.reduce((w, s) => Math.max(w, s.path.split('/').pop().length), 0);
  for (let i = 0; i < shown.length; i++) {
    const s = shown[i];
    const name = s.path.split('/').pop();
    const pad = ' '.repeat(Math.max(0, col1w - name.length));
    const idx = String(i + 1).padStart(2, ' ');
    console.log(
      `  \x1b[2m${idx}\x1b[0m  \x1b[33m${name}\x1b[0m${pad}  ${formatDate(s.mtime)}  \x1b[2m${formatSize(s.size)}\x1b[0m`
    );
  }
  if (sessions.length > MAX) console.log(`  \x1b[2m... and ${sessions.length - MAX} more\x1b[0m`);
  console.log();
}

async function cmdAllToday(outputDir) {
  const sessions = await findToday();
  if (!sessions.length) {
    info('No sessions found for today.');
    return;
  }
  info(`Converting ${sessions.length} session(s) from today…`);
  const dest = outputDir ?? join(tmpdir(), 'claude-replay');
  for (const s of sessions) {
    const name = s.path.split('/').pop().replace('.jsonl', '') + '.html';
    const out = join(dest, name);
    try {
      const html = await convertFile(s.path);
      await writeHTML(html, out);
      success(`${name} → ${out}`);
    } catch (err) {
      console.error(`  \x1b[31mskipped\x1b[0m ${s.path.split('/').pop()} — ${err.message}`);
    }
  }
  info(`Done. Files in: ${dest}`);
  await openFile(dest);
}

function printHelp() {
  console.log(`
\x1b[1mclaude-replay\x1b[0m — Beautiful HTML transcripts for Claude Code sessions

\x1b[1mUSAGE\x1b[0m
  claude-replay                        Convert most recent session and open it
  claude-replay <path>                 Convert specific .jsonl file
  claude-replay --list                 List recent sessions
  claude-replay --all-today            Convert all today's sessions
  claude-replay --output <path>        Save HTML to specific path
  claude-replay --help                 Show this help

\x1b[1mEXAMPLES\x1b[0m
  claude-replay
  claude-replay ~/.claude/projects/my-project/session.jsonl
  claude-replay --list
  claude-replay --all-today --output ~/Desktop/sessions/
`);
}

// ─── Argument parsing ─────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }

  if (args.includes('--list') || args.includes('-l')) {
    await cmdList();
    return;
  }

  if (args.includes('--all-today')) {
    const outIdx = args.indexOf('--output');
    const outputDir = outIdx !== -1 ? resolve(args[outIdx + 1]) : undefined;
    await cmdAllToday(outputDir);
    return;
  }

  // Collect --output value
  const outIdx = args.indexOf('--output');
  let outputPath;
  let remainingArgs = [...args];
  if (outIdx !== -1) {
    if (!args[outIdx + 1]) die('--output requires a path argument');
    outputPath = resolve(args[outIdx + 1]);
    remainingArgs.splice(outIdx, 2);
  }

  // First non-flag arg is the session path
  const sessionArg = remainingArgs.find(a => !a.startsWith('--'));

  if (sessionArg) {
    const sessionPath = resolve(sessionArg);
    await cmdConvert(sessionPath, outputPath);
    return;
  }

  // Default: most recent session
  const recent = await findMostRecent();
  if (!recent) die('No sessions found in ~/.claude/projects/');
  await cmdConvert(recent.path, outputPath);
}

main().catch(err => {
  die(err.message);
});
