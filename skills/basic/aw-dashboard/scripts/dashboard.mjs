#!/usr/bin/env node

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function parseCliArgs(argv) {
  const options = {
    port: Number(process.env.DASHBOARD_PORT || 4321),
    host: process.env.DASHBOARD_HOST || '127.0.0.1',
    once: false,
    root: '',
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      options.port = Number(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--port=')) {
      options.port = Number(arg.slice('--port='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      options.host = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      options.host = arg.slice('--host='.length);
    } else if (arg === '--root' && argv[i + 1]) {
      options.root = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--root=')) {
      options.root = arg.slice('--root='.length);
    } else if (arg === '--once') {
      options.once = true;
    }
  }

  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) {
    options.port = 4321;
  }

  return options;
}

function resolveRepoRoot(explicitRoot) {
  if (explicitRoot) {
    return path.resolve(explicitRoot);
  }
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, '.agents'))) {
    return cwd;
  }
  try {
    const gitRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (gitRoot) {
      return gitRoot;
    }
  } catch {
    return cwd;
  }
  return cwd;
}

function readJsonSafe(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readWorkflowConfig(repoRoot, rawOverride = null) {
  const workflowPath = path.join(repoRoot, '.agents', 'workflow.json');
  const raw = rawOverride || readJsonSafe(workflowPath) || {};
  const project = raw.project || {};
  const kanban = raw.kanban || {};
  const orchestration = raw.orchestration || {};
  const sandbox = raw.sandbox || {};

  return {
    name: typeof project.name === 'string' && project.name.trim() ? project.name.trim() : path.basename(repoRoot),
    stack: Array.isArray(project.stack) ? project.stack.filter(Boolean) : [],
    defaultBranch: typeof project.defaultBranch === 'string' && project.defaultBranch ? project.defaultBranch : 'main',
    smartZoneLimitTokens: Number(orchestration.smartZoneLimitTokens) || 100000,
    maxParallelWorktrees: Number(orchestration.maxParallelWorktrees) || 3,
    defaultTemplate: typeof orchestration.defaultTemplate === 'string' && orchestration.defaultTemplate
      ? orchestration.defaultTemplate
      : 'parallel-dag-with-review',
    ticketsDir: typeof kanban.ticketsDir === 'string' && kanban.ticketsDir ? kanban.ticketsDir : '.agents/tickets',
    worktreesDir: typeof sandbox.worktreesDir === 'string' && sandbox.worktreesDir ? sandbox.worktreesDir : '.worktrees',
    branchPrefix: typeof sandbox.branchPrefix === 'string' && sandbox.branchPrefix ? sandbox.branchPrefix : 'feat/',
    hasWorkflowFile: fs.existsSync(workflowPath),
  };
}

function unquoteYamlValue(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseBlockedByInline(value) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '[]' || trimmed.toLowerCase() === 'none' || trimmed.toLowerCase() === 'null') {
    return [];
  }
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
  return inner
    .split(',')
    .map((item) => unquoteYamlValue(item))
    .filter((item) => item && item.toLowerCase() !== 'none');
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { data: {}, body: content };
  }

  const lines = match[1].split(/\r?\n/);
  const data = {};
  let currentListKey = null;

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    const listItemMatch = line.match(/^\s*-\s+(.+)$/);
    if (listItemMatch && currentListKey) {
      if (!Array.isArray(data[currentListKey])) {
        data[currentListKey] = [];
      }
      const cleaned = unquoteYamlValue(listItemMatch[1]);
      if (cleaned) {
        data[currentListKey].push(cleaned);
      }
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      const key = kvMatch[1].trim();
      const rawVal = kvMatch[2].trim();
      if (key === 'blocked_by') {
        if (rawVal === '') {
          data[key] = [];
          currentListKey = key;
        } else {
          data[key] = parseBlockedByInline(rawVal);
          currentListKey = null;
        }
      } else {
        data[key] = unquoteYamlValue(rawVal);
        currentListKey = null;
      }
    }
  }

  return { data, body: match[2] || '' };
}

function parseChecklist(body) {
  const items = [];
  const lines = body.split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*-\s+\[([ xX])\]\s+(.+)$/);
    if (match) {
      items.push({
        done: match[1].toLowerCase() === 'x',
        text: match[2].trim(),
      });
    }
  }
  const completed = items.filter((item) => item.done).length;
  return { items, completed, total: items.length };
}

function extractFirstHeading(body) {
  const match = body.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : '';
}

function isCompletedStatus(status) {
  return status === 'done' || status === 'verified';
}

function normalizeSpecGroup(specPath) {
  const raw = String(specPath || '').trim().replace(/\\/g, '/');
  if (!raw) {
    return 'standalone';
  }
  const base = path.posix.basename(raw).replace(/\.md$/i, '').trim();
  return base || 'standalone';
}

function parseTicketContent(fileName, relFilePath, content) {
  const stem = fileName.slice(0, -3);
  const { data, body } = parseFrontmatter(content);
  const id = typeof data.id === 'string' && data.id.trim() ? data.id.trim() : stem;
  const title = (typeof data.title === 'string' && data.title.trim()) || extractFirstHeading(body) || id;
  const status = (typeof data.status === 'string' && data.status.trim() ? data.status.trim() : 'ready-for-agent').toLowerCase();
  const mode = (typeof data.mode === 'string' && data.mode.trim() ? data.mode.trim() : 'afk').toLowerCase();
  const blockedBy = Array.isArray(data.blocked_by) ? data.blocked_by : [];
  const spec = typeof data.spec === 'string' ? data.spec.trim() : '';
  const specGroup = normalizeSpecGroup(spec);
  const checklist = parseChecklist(body);

  return {
    id,
    file: relFilePath,
    title,
    status,
    mode: mode === 'hitl' ? 'hitl' : 'afk',
    blockedBy,
    spec,
    specGroup,
    checklist,
    body: body.trim(),
    rawContent: content,
  };
}

function readTickets(baseRoot, ticketsRelDir) {
  const ticketsDir = path.resolve(baseRoot, ticketsRelDir);
  if (!fs.existsSync(ticketsDir)) {
    return [];
  }

  let entries = [];
  try {
    entries = fs.readdirSync(ticketsDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const tickets = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }
    const filePath = path.join(ticketsDir, entry.name);
    let content = '';
    try {
      content = fs.readFileSync(filePath, 'utf8');
    } catch {
      continue;
    }

    tickets.push(parseTicketContent(entry.name, path.relative(baseRoot, filePath), content));
  }

  tickets.sort((a, b) => a.id.localeCompare(b.id));
  return tickets;
}

function readTicketsFromBranch(repoRoot, branchName, ticketsRelDir) {
  const posixDir = ticketsRelDir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!posixDir) {
    return [];
  }

  let listOutput = '';
  try {
    listOutput = execFileSync('git', ['ls-tree', '--name-only', branchName, '--', `${posixDir}/`], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return [];
  }

  const gitPaths = listOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.endsWith('.md'));

  const tickets = [];
  for (const gitPath of gitPaths) {
    let content = '';
    try {
      content = execFileSync('git', ['show', `${branchName}:${gitPath}`], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      continue;
    }
    tickets.push(parseTicketContent(path.posix.basename(gitPath), gitPath, content));
  }

  tickets.sort((a, b) => a.id.localeCompare(b.id));
  return tickets;
}

function readRuntimeTelemetry(repoRoot) {
  const runtimeDir = path.join(repoRoot, '.agents', 'runtime');
  const map = new Map();
  if (!fs.existsSync(runtimeDir)) {
    return map;
  }

  let entries = [];
  try {
    entries = fs.readdirSync(runtimeDir, { withFileTypes: true });
  } catch {
    return map;
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) {
      continue;
    }
    const parsed = readJsonSafe(path.join(runtimeDir, entry.name));
    if (!parsed || typeof parsed !== 'object') {
      continue;
    }
    const stem = entry.name.slice(0, -5);
    const ticketId = typeof parsed.ticket_id === 'string' && parsed.ticket_id.trim() ? parsed.ticket_id.trim() : stem;
    map.set(ticketId, {
      ticket_id: ticketId,
      phase: typeof parsed.phase === 'string' ? parsed.phase : 'unknown',
      attempt: Number(parsed.attempt) || 0,
      max_attempts: Number(parsed.max_attempts) || 0,
      context_tokens: Number(parsed.context_tokens) || 0,
      smart_zone_limit: Number(parsed.smart_zone_limit) || 0,
      updated_at: typeof parsed.updated_at === 'string' ? parsed.updated_at : '',
      last_message: typeof parsed.last_message === 'string' ? parsed.last_message : '',
      log_tail: typeof parsed.log_tail === 'string' ? parsed.log_tail : '',
    });
  }

  return map;
}

function extractTicketIdFromWorktree(wtPath, branch, branchPrefix) {
  const base = path.basename(wtPath || '');
  if (base.startsWith('wt-')) {
    return base.slice(3);
  }
  if (branch && branchPrefix && branch.startsWith(branchPrefix)) {
    return branch.slice(branchPrefix.length);
  }
  if (branch && branch.startsWith('feat/')) {
    return branch.slice(5);
  }
  return null;
}

function readCurrentBranch(repoRoot) {
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return branch || '';
  } catch {
    return '';
  }
}

function readLocalBranches(repoRoot) {
  try {
    const stdout = execFileSync('git', ['for-each-ref', '--format=%(refname:short)', 'refs/heads/'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function readWorktrees(repoRoot, worktreesRelDir, branchPrefix) {
  const byTicket = new Map();
  const list = [];
  const gitList = [];
  const resolvedRoot = path.resolve(repoRoot);

  try {
    const stdout = execFileSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const blocks = stdout.trim().split(/\r?\n\r?\n/);
    for (const block of blocks) {
      if (!block.trim()) {
        continue;
      }
      let wtPath = '';
      let head = '';
      let branch = '';
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) {
          wtPath = line.slice('worktree '.length).trim();
        } else if (line.startsWith('HEAD ')) {
          head = line.slice('HEAD '.length).trim();
        } else if (line.startsWith('branch ')) {
          branch = line.slice('branch '.length).trim().replace(/^refs\/heads\//, '');
        }
      }
      const absPath = wtPath ? path.resolve(wtPath) : '';
      if (!absPath || absPath === resolvedRoot) {
        continue;
      }
      const ticketId = extractTicketIdFromWorktree(absPath, branch, branchPrefix);
      const record = {
        ticketId,
        name: path.basename(absPath),
        path: path.relative(repoRoot, absPath) || absPath,
        absPath,
        branch,
        head: head.slice(0, 8),
      };
      list.push(record);
      gitList.push(record);
      if (ticketId) {
        byTicket.set(ticketId, record);
      }
    }
  } catch {
  }

  const wtDir = path.resolve(repoRoot, worktreesRelDir);
  if (fs.existsSync(wtDir)) {
    try {
      const entries = fs.readdirSync(wtDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith('wt-')) {
          continue;
        }
        const ticketId = entry.name.slice(3);
        if (!byTicket.has(ticketId)) {
          const fullPath = path.resolve(wtDir, entry.name);
          const record = {
            ticketId,
            name: entry.name,
            path: path.relative(repoRoot, fullPath),
            absPath: fullPath,
            branch: `${branchPrefix}${ticketId}`,
            head: '',
          };
          list.push(record);
          byTicket.set(ticketId, record);
        }
      }
    } catch {
    }
  }

  return { byTicket, list, gitList };
}

function enumerateGraphSources(repoRoot, gitWorktrees) {
  const currentBranch = readCurrentBranch(repoRoot);
  const sources = [
    {
      id: 'current',
      label: currentBranch ? `Current Working Tree (${currentBranch})` : 'Current Working Tree',
      kind: 'current',
      branch: currentBranch,
    },
  ];

  for (const wt of gitWorktrees) {
    sources.push({
      id: `worktree:${wt.absPath}`,
      label: wt.branch ? `Worktree: ${wt.name} (${wt.branch})` : `Worktree: ${wt.name}`,
      kind: 'worktree',
      path: wt.absPath,
      branch: wt.branch,
    });
  }

  const branches = readLocalBranches(repoRoot);
  for (const branchName of branches) {
    if (currentBranch && branchName === currentBranch) {
      continue;
    }
    sources.push({
      id: `branch:${branchName}`,
      label: `Branch: ${branchName}`,
      kind: 'branch',
      branch: branchName,
    });
  }

  return sources;
}

function analyzeDag(tickets, worktreeByTicket, runtimeMap, smartZoneLimitTokens) {
  const ticketById = new Map();
  for (const ticket of tickets) {
    ticketById.set(ticket.id, ticket);
  }

  const outgoing = new Map();
  const indegree = new Map();
  const edges = [];

  for (const ticket of tickets) {
    outgoing.set(ticket.id, []);
    indegree.set(ticket.id, 0);
  }

  for (const ticket of tickets) {
    const seenDeps = new Set();
    for (const depId of ticket.blockedBy) {
      if (depId === ticket.id || !ticketById.has(depId) || seenDeps.has(depId)) {
        continue;
      }
      seenDeps.add(depId);
      outgoing.get(depId).push(ticket.id);
      indegree.set(ticket.id, (indegree.get(ticket.id) || 0) + 1);
      edges.push({
        from: depId,
        to: ticket.id,
        onCriticalPath: false,
      });
    }
  }

  const layers = new Map();
  const queue = [];
  for (const ticket of tickets) {
    if ((indegree.get(ticket.id) || 0) === 0) {
      layers.set(ticket.id, 0);
      queue.push(ticket.id);
    }
  }

  const topoOrder = [];
  let cursor = 0;
  while (cursor < queue.length) {
    const current = queue[cursor];
    cursor += 1;
    topoOrder.push(current);
    const currentLayer = layers.get(current) || 0;
    for (const next of outgoing.get(current) || []) {
      const candidateLayer = currentLayer + 1;
      if (!layers.has(next) || candidateLayer > layers.get(next)) {
        layers.set(next, candidateLayer);
      }
      const nextIn = (indegree.get(next) || 1) - 1;
      indegree.set(next, nextIn);
      if (nextIn === 0) {
        queue.push(next);
      }
    }
  }

  const visitedSet = new Set(topoOrder);
  const cycleNodeIds = new Set();
  let maxAssignedLayer = 0;
  for (const layerVal of layers.values()) {
    if (layerVal > maxAssignedLayer) {
      maxAssignedLayer = layerVal;
    }
  }

  for (const ticket of tickets) {
    if (!visitedSet.has(ticket.id)) {
      cycleNodeIds.add(ticket.id);
      layers.set(ticket.id, topoOrder.length > 0 ? maxAssignedLayer + 1 : 0);
    }
  }

  const longestPath = new Map();
  const predecessor = new Map();
  for (const id of topoOrder) {
    longestPath.set(id, 1);
    predecessor.set(id, null);
  }

  for (const id of topoOrder) {
    const baseLen = longestPath.get(id) || 1;
    for (const next of outgoing.get(id) || []) {
      if (!visitedSet.has(next)) {
        continue;
      }
      if (baseLen + 1 > (longestPath.get(next) || 0)) {
        longestPath.set(next, baseLen + 1);
        predecessor.set(next, id);
      }
    }
  }

  let bestEnd = null;
  let bestLen = 0;
  for (const id of topoOrder) {
    const len = longestPath.get(id) || 0;
    if (len > bestLen) {
      bestLen = len;
      bestEnd = id;
    }
  }

  const criticalPath = [];
  let walker = bestEnd;
  while (walker) {
    criticalPath.push(walker);
    walker = predecessor.get(walker) || null;
  }
  criticalPath.reverse();

  const criticalNodeSet = new Set(criticalPath);
  const criticalEdgeSet = new Set();
  for (let i = 0; i < criticalPath.length - 1; i += 1) {
    criticalEdgeSet.add(`${criticalPath[i]}->${criticalPath[i + 1]}`);
  }

  for (const edge of edges) {
    edge.onCriticalPath = criticalEdgeSet.has(`${edge.from}->${edge.to}`);
  }

  const layerBuckets = new Map();
  const nodes = tickets.map((ticket) => {
    const unresolvedBlockers = ticket.blockedBy.filter((depId) => {
      const dep = ticketById.get(depId);
      return !dep || !isCompletedStatus(dep.status);
    });
    const runtimeRaw = runtimeMap.get(ticket.id) || null;
    const runtime = runtimeRaw
      ? {
          ...runtimeRaw,
          smart_zone_limit: runtimeRaw.smart_zone_limit || smartZoneLimitTokens,
        }
      : null;

    let effectiveStatus = ticket.status;
    if (runtime && runtime.phase === 'failed') {
      effectiveStatus = 'failed';
    } else if ((ticket.status === 'ready-for-agent' || ticket.status === 'todo') && unresolvedBlockers.length > 0) {
      effectiveStatus = 'blocked';
    }

    const layer = layers.get(ticket.id) || 0;
    if (!layerBuckets.has(layer)) {
      layerBuckets.set(layer, []);
    }
    layerBuckets.get(layer).push(ticket.id);

    return {
      ...ticket,
      effectiveStatus,
      unresolvedBlockers,
      blocks: outgoing.get(ticket.id) || [],
      layer,
      inCycle: cycleNodeIds.has(ticket.id),
      onCriticalPath: criticalNodeSet.has(ticket.id),
      worktree: worktreeByTicket.get(ticket.id) || null,
      runtime,
    };
  });

  const sortedLayerKeys = Array.from(layerBuckets.keys()).sort((a, b) => a - b);
  const layerGroups = sortedLayerKeys.map((layerIndex) => ({
    layer: layerIndex,
    ticketIds: layerBuckets.get(layerIndex),
  }));

  const totalTickets = nodes.length;
  const doneTickets = nodes.filter((n) => isCompletedStatus(n.effectiveStatus)).length;
  const inProgressTickets = nodes.filter((n) => n.effectiveStatus === 'in-progress' || n.effectiveStatus === 'in-review').length;
  const blockedTickets = nodes.filter((n) => n.effectiveStatus === 'blocked').length;
  const readyTickets = nodes.filter((n) => n.effectiveStatus === 'ready-for-agent' || n.effectiveStatus === 'todo').length;
  const failedTickets = nodes.filter((n) => n.effectiveStatus === 'failed').length;
  const afkCount = nodes.filter((n) => n.mode === 'afk').length;
  const hitlCount = nodes.filter((n) => n.mode === 'hitl').length;
  const edgeCount = edges.length;
  const criticalPathLength = criticalPath.length;
  const maxParallelism = layerGroups.reduce((max, group) => Math.max(max, group.ticketIds.length), 0);
  const activeWorktreesCount = worktreeByTicket.size;
  const hasCycle = cycleNodeIds.size > 0;

  const complexityScore = totalTickets === 0
    ? 0
    : totalTickets * 3 + edgeCount * 4 + criticalPathLength * 5 + maxParallelism * 3 + hitlCount * 4 + (hasCycle ? 20 : 0);

  let complexityLabel = 'Low';
  if (complexityScore >= 80) {
    complexityLabel = 'High';
  } else if (complexityScore >= 35) {
    complexityLabel = 'Medium';
  }

  return {
    nodes,
    edges,
    dag: {
      layers: layerGroups,
      criticalPath,
      hasCycle,
    },
    metrics: {
      totalTickets,
      doneTickets,
      inProgressTickets,
      blockedTickets,
      readyTickets,
      failedTickets,
      progressPercent: totalTickets > 0 ? Math.round((doneTickets / totalTickets) * 100) : 0,
      edgeCount,
      criticalPathLength,
      maxParallelism,
      afkCount,
      hitlCount,
      activeWorktreesCount,
      complexityScore,
      complexityLabel,
    },
  };
}

const CORE_AGENT_ROLES = [
  { name: 'explorer', model: 'haiku', provider: 'claude' },
  { name: 'implementer', model: 'sonnet', provider: 'claude' },
  { name: 'tester', model: 'sonnet', provider: 'claude' },
  { name: 'reviewer', model: 'opus', provider: 'claude' },
  { name: 'merger', model: 'sonnet', provider: 'claude' },
];

const AGENT_SORT_ORDER = ['explorer', 'planner', 'implementer', 'tester', 'reviewer', 'merger'];

function normalizeAgentKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readAgents(repoRoot, workflowRaw, runtimeMap) {
  const orchestration = (workflowRaw && workflowRaw.orchestration) || {};
  const defaultSmartZoneLimit = Number(orchestration.smartZoneLimitTokens) || 100000;
  const rolesObj = (orchestration.roles && typeof orchestration.roles === 'object') ? orchestration.roles : {};

  const roleByKey = new Map();
  const roleByFile = new Map();
  for (const [roleName, roleCfg] of Object.entries(rolesObj)) {
    if (!roleCfg || typeof roleCfg !== 'object') {
      continue;
    }
    const entry = {
      name: roleName,
      provider: typeof roleCfg.provider === 'string' && roleCfg.provider.trim() ? roleCfg.provider.trim() : 'claude',
      model: typeof roleCfg.model === 'string' && roleCfg.model.trim() ? roleCfg.model.trim() : '',
      agentFile: typeof roleCfg.agentFile === 'string' ? roleCfg.agentFile.trim() : '',
    };
    roleByKey.set(normalizeAgentKey(roleName), entry);
    if (entry.agentFile) {
      roleByFile.set(path.basename(entry.agentFile, '.md').toLowerCase(), entry);
    }
  }

  const agentsByKey = new Map();
  const agentsDir = path.join(repoRoot, '.agents', 'agents');
  if (fs.existsSync(agentsDir)) {
    let entries = [];
    try {
      entries = fs.readdirSync(agentsDir, { withFileTypes: true });
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) {
        continue;
      }
      const stem = entry.name.slice(0, -3);
      let content = '';
      try {
        content = fs.readFileSync(path.join(agentsDir, entry.name), 'utf8');
      } catch {
        continue;
      }
      const { data } = parseFrontmatter(content);
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : stem;
      const key = normalizeAgentKey(name);
      const matchedRole = roleByFile.get(stem.toLowerCase()) || roleByKey.get(key) || null;
      const fmModel = typeof data.model === 'string' && data.model.trim() ? data.model.trim() : '';
      agentsByKey.set(key, {
        name,
        model: (matchedRole && matchedRole.model) || fmModel || 'sonnet',
        provider: (matchedRole && matchedRole.provider) || 'claude',
      });
    }
  }

  for (const [key, roleEntry] of roleByKey.entries()) {
    if (!agentsByKey.has(key)) {
      agentsByKey.set(key, {
        name: roleEntry.name,
        model: roleEntry.model || 'sonnet',
        provider: roleEntry.provider || 'claude',
      });
    }
  }

  if (agentsByKey.size === 0) {
    for (const core of CORE_AGENT_ROLES) {
      agentsByKey.set(normalizeAgentKey(core.name), { ...core });
    }
  }

  const runtimeByPhase = new Map();
  for (const rt of runtimeMap.values()) {
    const phaseKey = normalizeAgentKey(rt.phase);
    if (!phaseKey) {
      continue;
    }
    if (!runtimeByPhase.has(phaseKey)) {
      runtimeByPhase.set(phaseKey, []);
    }
    runtimeByPhase.get(phaseKey).push(rt);
  }

  const agents = Array.from(agentsByKey.entries()).map(([key, agent]) => {
    const matchedRuns = runtimeByPhase.get(key) || [];
    const activeRuns = matchedRuns
      .map((rt) => ({
        ticketId: rt.ticket_id,
        attempt: rt.attempt || 0,
        maxAttempts: rt.max_attempts || 0,
        contextTokens: rt.context_tokens || 0,
        smartZoneLimit: rt.smart_zone_limit || defaultSmartZoneLimit,
        updatedAt: rt.updated_at || '',
      }))
      .sort((a, b) => a.ticketId.localeCompare(b.ticketId));

    return {
      name: agent.name,
      model: agent.model,
      provider: agent.provider,
      status: activeRuns.length > 0 ? 'active' : 'idle',
      activeCount: activeRuns.length,
      activeTicketId: activeRuns[0]?.ticketId || null,
      activeRuns,
    };
  });

  agents.sort((a, b) => {
    const ai = AGENT_SORT_ORDER.indexOf(a.name.toLowerCase());
    const bi = AGENT_SORT_ORDER.indexOf(b.name.toLowerCase());
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return a.name.localeCompare(b.name);
  });

  return agents;
}

const IMAGE_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function isSafePathSegment(segment) {
  if (typeof segment !== 'string' || !segment || segment === '.' || segment === '..') {
    return false;
  }
  if (segment.includes('..') || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
    return false;
  }
  return true;
}

function parseCommitTrailers(body) {
  const trailers = {
    tickets: [],
    verified: '',
    reviewed: '',
    pr: '',
  };
  const lines = String(body || '').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*(Ticket|Verified|Reviewed|PR)\s*:\s*(.+)$/i);
    if (!match) {
      continue;
    }
    const key = match[1].toLowerCase();
    const val = match[2].trim();
    if (!val) {
      continue;
    }
    if (key === 'ticket') {
      trailers.tickets.push(val);
    } else if (key === 'verified' && !trailers.verified) {
      trailers.verified = val;
    } else if (key === 'reviewed' && !trailers.reviewed) {
      trailers.reviewed = val;
    } else if (key === 'pr' && !trailers.pr) {
      trailers.pr = val;
    }
  }
  return trailers;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readTicketCommits(repoRoot, tickets, ticketsRelDir) {
  const commitsByTicket = new Map();
  for (const ticket of tickets) {
    commitsByTicket.set(ticket.id, []);
  }
  if (tickets.length === 0) {
    return commitsByTicket;
  }

  let rawLog = '';
  try {
    rawLog = execFileSync(
      'git',
      ['log', '--format=%x1d%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f%b%x1e', '--numstat', '-n', '300'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 24 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
  } catch {
    return commitsByTicket;
  }

  const normTicketsDir = String(ticketsRelDir || '.agents/tickets')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');

  const idByLower = new Map();
  const ticketByFilePath = new Map();
  const prefixBuckets = new Map();
  const idPatterns = [];

  for (const ticket of tickets) {
    const lower = ticket.id.toLowerCase();
    idByLower.set(lower, ticket.id);
    ticketByFilePath.set(`.agents/tickets/${ticket.id}.md`, ticket.id);
    if (normTicketsDir) {
      ticketByFilePath.set(`${normTicketsDir}/${ticket.id}.md`, ticket.id);
    }
    if (ticket.file) {
      ticketByFilePath.set(String(ticket.file).replace(/\\/g, '/').replace(/^\.\//, ''), ticket.id);
    }
    const prefixMatch = ticket.id.match(/^(\d+)(?:-|$)/);
    if (prefixMatch) {
      const prefix = prefixMatch[1];
      if (!prefixBuckets.has(prefix)) {
        prefixBuckets.set(prefix, []);
      }
      prefixBuckets.get(prefix).push(ticket.id);
    }
    idPatterns.push({
      id: ticket.id,
      lower,
      regex: new RegExp(`(?:^|[^a-z0-9_-])${escapeRegExp(lower)}(?:$|[^a-z0-9_-])`, 'i'),
    });
  }

  const uniquePrefixMap = new Map();
  for (const [prefix, ids] of prefixBuckets.entries()) {
    if (ids.length === 1) {
      uniquePrefixMap.set(prefix, ids[0]);
    }
  }

  const chunks = rawLog.split('\x1d');
  for (const chunk of chunks) {
    if (!chunk) {
      continue;
    }
    const sepIdx = chunk.indexOf('\x1e');
    if (sepIdx === -1) {
      continue;
    }
    const headerPart = chunk.slice(0, sepIdx);
    const numstatPart = chunk.slice(sepIdx + 1);
    const fields = headerPart.split('\x1f');
    if (fields.length < 5) {
      continue;
    }

    const sha = (fields[0] || '').trim();
    const shortSha = (fields[1] || '').trim();
    const author = (fields[2] || '').trim();
    const date = (fields[3] || '').trim();
    const subject = (fields[4] || '').trim();
    const body = (fields[5] || '').trim();
    if (!sha) {
      continue;
    }

    const files = [];
    let totalAdded = 0;
    let totalDeleted = 0;
    for (const line of numstatPart.split(/\r?\n/)) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) {
        continue;
      }
      const added = m[1] === '-' ? 0 : Number(m[1]);
      const deleted = m[2] === '-' ? 0 : Number(m[2]);
      const filePath = m[3].trim();
      totalAdded += added;
      totalDeleted += deleted;
      files.push({ path: filePath, added, deleted });
    }

    const trailers = parseCommitTrailers(body);
    const matchedIds = new Set();

    for (const rawTicketVal of trailers.tickets) {
      const trimmedVal = rawTicketVal.trim().toLowerCase();
      if (idByLower.has(trimmedVal)) {
        matchedIds.add(idByLower.get(trimmedVal));
      } else if (uniquePrefixMap.has(trimmedVal)) {
        matchedIds.add(uniquePrefixMap.get(trimmedVal));
      }
    }

    for (const fileEntry of files) {
      const cleanPath = fileEntry.path.replace(/\\/g, '/').replace(/^\.\//, '');
      const directId = ticketByFilePath.get(cleanPath);
      if (directId) {
        matchedIds.add(directId);
      }
    }

    const searchableText = `${subject}\n${body}`;
    const searchableLower = searchableText.toLowerCase();
    for (const entry of idPatterns) {
      if (searchableLower.includes(entry.lower) && entry.regex.test(searchableText)) {
        matchedIds.add(entry.id);
      }
    }

    const branchPrefixRe = /(?:feat|fix|chore|ticket|refactor|docs|test|hotfix)\/(\d+)(?:[^0-9]|$)/gi;
    let prefixHit = branchPrefixRe.exec(searchableText);
    while (prefixHit) {
      const matched = uniquePrefixMap.get(prefixHit[1]);
      if (matched) {
        matchedIds.add(matched);
      }
      prefixHit = branchPrefixRe.exec(searchableText);
    }

    const ticketNumRe = /\bticket\s*#?(\d+)\b/gi;
    let ticketHit = ticketNumRe.exec(searchableText);
    while (ticketHit) {
      const matched = uniquePrefixMap.get(ticketHit[1]);
      if (matched) {
        matchedIds.add(matched);
      }
      ticketHit = ticketNumRe.exec(searchableText);
    }

    if (matchedIds.size === 0) {
      continue;
    }

    const commitRecord = {
      sha,
      shortSha,
      author,
      date,
      subject,
      trailers: {
        ticket: trailers.tickets[0] || '',
        verified: trailers.verified,
        reviewed: trailers.reviewed,
        pr: trailers.pr,
      },
      files: files.slice(0, 40),
      fileCount: files.length,
      totalAdded,
      totalDeleted,
    };

    for (const ticketId of matchedIds) {
      const list = commitsByTicket.get(ticketId);
      if (list && list.length < 5) {
        list.push(commitRecord);
      }
    }
  }

  return commitsByTicket;
}

function readLocalEvidence(repoRoot, ticketId) {
  const empty = { proof: null, screenshots: [] };
  if (!isSafePathSegment(ticketId)) {
    return empty;
  }
  const evidenceDir = path.resolve(repoRoot, '.agents', 'evidence', ticketId);
  if (!fs.existsSync(evidenceDir)) {
    return empty;
  }

  let proof = null;
  const proofRaw = readJsonSafe(path.join(evidenceDir, 'proof.json'));
  if (proofRaw && typeof proofRaw === 'object') {
    proof = {
      commit_sha: typeof proofRaw.commit_sha === 'string' ? proofRaw.commit_sha.trim() : '',
      pr_url: typeof proofRaw.pr_url === 'string' ? proofRaw.pr_url.trim() : '',
      verify_summary: typeof proofRaw.verify_summary === 'string' ? proofRaw.verify_summary.trim() : '',
      reviewer_verdict: typeof proofRaw.reviewer_verdict === 'string' ? proofRaw.reviewer_verdict.trim() : '',
      notes: typeof proofRaw.notes === 'string' ? proofRaw.notes.trim() : '',
      captured_at: typeof proofRaw.captured_at === 'string' ? proofRaw.captured_at.trim() : '',
    };
  }

  const screenshots = [];
  let entries = [];
  try {
    entries = fs.readdirSync(evidenceDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  for (const entry of entries) {
    if (!entry.isFile() || !isSafePathSegment(entry.name)) {
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (!IMAGE_MIME_TYPES[ext]) {
      continue;
    }
    screenshots.push({
      name: entry.name,
      url: `/api/evidence/${encodeURIComponent(ticketId)}/${encodeURIComponent(entry.name)}`,
    });
  }
  screenshots.sort((a, b) => a.name.localeCompare(b.name));

  return { proof, screenshots };
}

function buildSpecGroups(nodes) {
  const groups = new Map();
  for (const node of nodes) {
    const id = node.specGroup || 'standalone';
    if (!groups.has(id)) {
      groups.set(id, {
        id,
        label: id === 'standalone' ? 'Standalone' : id,
        count: 0,
        doneCount: 0,
      });
    }
    const entry = groups.get(id);
    entry.count += 1;
    if (isCompletedStatus(node.effectiveStatus)) {
      entry.doneCount += 1;
    }
  }

  return Array.from(groups.values()).sort((a, b) => {
    if (a.id === 'standalone' && b.id !== 'standalone') return 1;
    if (b.id === 'standalone' && a.id !== 'standalone') return -1;
    if (b.count !== a.count) return b.count - a.count;
    return a.id.localeCompare(b.id);
  });
}

function buildDashboardState(repoRoot, requestedSource = 'current') {
  const workflowRaw = readJsonSafe(path.join(repoRoot, '.agents', 'workflow.json')) || {};
  const project = readWorkflowConfig(repoRoot, workflowRaw);
  const runtimeMap = readRuntimeTelemetry(repoRoot);
  const agents = readAgents(repoRoot, workflowRaw, runtimeMap);
  const worktrees = readWorktrees(repoRoot, project.worktreesDir, project.branchPrefix);
  const sources = enumerateGraphSources(repoRoot, worktrees.gitList);
  const activeSourceObj = sources.find((s) => s.id === requestedSource) || sources[0];

  let tickets = [];
  if (activeSourceObj.kind === 'worktree') {
    tickets = readTickets(activeSourceObj.path, project.ticketsDir);
  } else if (activeSourceObj.kind === 'branch') {
    tickets = readTicketsFromBranch(repoRoot, activeSourceObj.branch, project.ticketsDir);
  } else {
    tickets = readTickets(repoRoot, project.ticketsDir);
  }

  const analysis = analyzeDag(tickets, worktrees.byTicket, runtimeMap, project.smartZoneLimitTokens);
  const commitsByTicket = readTicketCommits(repoRoot, tickets, project.ticketsDir);
  const nodes = analysis.nodes.map((node) => {
    const localEvidence = readLocalEvidence(repoRoot, node.id);
    return {
      ...node,
      evidence: {
        commits: commitsByTicket.get(node.id) || [],
        proof: localEvidence.proof,
        screenshots: localEvidence.screenshots,
      },
    };
  });
  const specs = buildSpecGroups(nodes);

  return {
    generatedAt: new Date().toISOString(),
    repoRoot,
    activeSource: activeSourceObj.id,
    sources,
    specs,
    project,
    metrics: analysis.metrics,
    dag: analysis.dag,
    nodes,
    edges: analysis.edges,
    worktrees: worktrees.list,
    agents,
  };
}

function renderDashboardHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Agents Workflow — Live DAG Studio</title>
  <style>
    :root {
      --bg-frame: #111113;
      --bg-canvas: #121214;
      --bg-panel: #18181a;
      --bg-card: #1e1e21;
      --bg-card-hover: #252529;
      --bg-input: #141416;
      --bg-toolbar: #1b1b1e;
      --border-panel: #29292d;
      --border-canvas: #26262a;
      --border-card: #2c2c31;
      --border-hover: #3c3c42;
      --border-subtle: #232327;
      --accent: #a3d5f5;
      --accent-ink: #111214;
      --text-primary: #f2f2f4;
      --text-secondary: #8b8b94;
      --text-tertiary: #5d5d66;
      --syn-lilac: #b79cf7;
      --syn-amber: #e5a972;
      --syn-mint: #7ec8a0;
      --syn-rose: #e27878;
      --st-done: #7ec8a0;
      --st-progress: #a3d5f5;
      --st-review: #b79cf7;
      --st-ready: #d4d4dc;
      --st-blocked: #6f6f78;
      --st-failed: #e27878;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      background: var(--bg-frame);
      color: var(--text-primary);
      font-family: var(--sans);
      font-size: 13px;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
    }
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb { background: #2c2c32; border-radius: 99px; }
    ::-webkit-scrollbar-thumb:hover { background: #3e3e46; }

    .studio {
      display: flex;
      gap: 0;
      padding: 12px;
      height: 100vh;
      width: 100vw;
      background: var(--bg-frame);
    }

    .main-col {
      flex: 1 1 auto;
      display: flex;
      flex-direction: column;
      gap: 0;
      min-width: 0;
      min-height: 0;
    }

    .canvas-shell {
      position: relative;
      flex: 0 0 62%;
      min-height: 220px;
      background-color: var(--bg-canvas);
      background-image: radial-gradient(#222227 1px, transparent 1px);
      background-size: 24px 24px;
      border: 1px solid var(--border-canvas);
      border-radius: 16px;
      overflow: hidden;
      user-select: none;
    }

    .splitter {
      position: relative;
      flex-shrink: 0;
      user-select: none;
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .splitter-h {
      height: 12px;
      width: 100%;
      cursor: ns-resize;
    }
    .splitter-h::after {
      content: '';
      width: 44px;
      height: 2px;
      border-radius: 99px;
      background: #29292f;
      transition: background 120ms ease, width 120ms ease;
    }
    .splitter-h:hover::after,
    .splitter-h.dragging::after {
      background: var(--accent);
      width: 72px;
    }
    .splitter-v {
      width: 12px;
      height: 100%;
      cursor: ew-resize;
    }
    .splitter-v::after {
      content: '';
      height: 44px;
      width: 2px;
      border-radius: 99px;
      background: #29292f;
      transition: background 120ms ease, height 120ms ease;
    }
    .splitter-v:hover::after,
    .splitter-v.dragging::after {
      background: var(--accent);
      height: 72px;
    }
    body.resizing-h,
    body.resizing-h * {
      cursor: ns-resize !important;
      user-select: none !important;
    }
    body.resizing-v,
    body.resizing-v * {
      cursor: ew-resize !important;
      user-select: none !important;
    }

    .canvas-viewport {
      position: absolute;
      inset: 0;
      cursor: grab;
    }
    .canvas-viewport.dragging { cursor: grabbing; }

    svg.dag-svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .toolbar-tl {
      position: absolute;
      top: 14px;
      left: 14px;
      z-index: 10;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      pointer-events: none;
    }
    .toolbar-tl > * { pointer-events: auto; }

    .pill-bar {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 4px;
      background: var(--bg-toolbar);
      border: 1px solid #2d2d31;
      border-radius: 12px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
    }

    .toolbar-tr {
      position: absolute;
      top: 14px;
      right: 14px;
      z-index: 10;
    }

    .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      border: 1px solid transparent;
      border-radius: 8px;
      background: transparent;
      color: var(--text-secondary);
      cursor: pointer;
      padding: 0;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .icon-btn:hover {
      background: var(--bg-card-hover);
      color: var(--text-primary);
    }
    .icon-btn.active {
      background: rgba(163, 213, 245, 0.14);
      color: var(--accent);
      border-color: rgba(163, 213, 245, 0.35);
    }
    .icon-btn.brand-btn {
      color: var(--text-primary);
      background: #222226;
      border-color: #2f2f35;
    }

    .pill-sep {
      width: 1px;
      height: 18px;
      background: #2b2b30;
      margin: 0 3px;
    }

    .toolbar-selects {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .source-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 0 10px;
      height: 32px;
      background: var(--bg-toolbar);
      border: 1px solid #2d2d31;
      border-radius: 10px;
      color: var(--text-secondary);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .source-pill:hover {
      border-color: var(--border-hover);
    }
    .source-select {
      appearance: none;
      -webkit-appearance: none;
      -moz-appearance: none;
      background: transparent;
      border: none;
      color: var(--text-primary);
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 500;
      padding: 0 18px 0 0;
      cursor: pointer;
      outline: none;
      max-width: 220px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .source-select option {
      background: var(--bg-panel);
      color: var(--text-primary);
    }
    .source-chevron {
      margin-left: -14px;
      pointer-events: none;
      color: var(--text-secondary);
      flex-shrink: 0;
    }

    .live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 12px;
      margin-left: 2px;
      border-radius: 8px;
      background: var(--accent);
      color: var(--accent-ink);
      font-size: 12px;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
      border: none;
      cursor: pointer;
      transition: filter 120ms ease;
    }
    .live-pill:hover { filter: brightness(1.06); }
    .live-pill.paused {
      background: #2a2a30;
      color: var(--text-primary);
    }
    .live-pill.offline {
      background: rgba(226, 120, 120, 0.2);
      color: var(--syn-rose);
      border: 1px solid rgba(226, 120, 120, 0.35);
    }
    .live-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--accent-ink);
    }
    .live-pill.paused .live-dot { background: var(--text-secondary); }
    .live-pill.offline .live-dot { background: var(--syn-rose); }

    .filter-dock {
      position: absolute;
      bottom: 14px;
      left: 14px;
      z-index: 10;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .dock-btn {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border-radius: 50%;
      background: #1d1d20;
      border: 1px solid #2f2f34;
      color: var(--text-secondary);
      cursor: pointer;
      padding: 0;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
      transition: background 120ms ease, border-color 120ms ease, color 120ms ease, transform 120ms ease;
    }
    .dock-btn:hover {
      background: var(--bg-card-hover);
      border-color: var(--border-hover);
      color: var(--text-primary);
      transform: translateY(-1px);
    }
    .dock-btn.active {
      background: #24262b;
      border-color: var(--accent);
      color: var(--accent);
      box-shadow: 0 0 0 2px rgba(163, 213, 245, 0.16);
    }
    .dock-count {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 15px;
      height: 15px;
      padding: 0 4px;
      border-radius: 99px;
      background: #27272c;
      border: 1px solid #393941;
      color: var(--text-primary);
      font-family: var(--mono);
      font-size: 9px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
    }
    .dock-btn.active .dock-count {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--accent-ink);
    }

    .node-group { cursor: pointer; }
    .node-group.dimmed { opacity: 0.22; }
    .node-title {
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 500;
      fill: var(--text-primary);
      paint-order: stroke;
      stroke: var(--bg-canvas);
      stroke-width: 3.5px;
      stroke-linejoin: round;
    }
    .node-sub {
      font-family: var(--mono);
      font-size: 10px;
      fill: var(--text-secondary);
      paint-order: stroke;
      stroke: var(--bg-canvas);
      stroke-width: 3.5px;
      stroke-linejoin: round;
    }
    .edge-path {
      fill: none;
      stroke: #34343a;
      stroke-width: 1.25;
      transition: stroke 140ms ease, opacity 140ms ease;
    }
    .edge-path.accent {
      stroke: var(--accent);
      stroke-width: 1.6;
    }
    .edge-path.dimmed { opacity: 0.14; }
    .edge-pill-group.dimmed { opacity: 0.16; }
    .dag-svg.zoom-compact .edge-pill-group { display: none; }

    .empty-state {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      pointer-events: none;
    }
    .empty-card {
      pointer-events: auto;
      max-width: 440px;
      padding: 24px 26px;
      background: var(--bg-panel);
      border: 1px solid var(--border-panel);
      border-radius: 14px;
      text-align: center;
    }
    .empty-card h2 {
      margin: 0 0 8px 0;
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .empty-card p {
      margin: 0 0 14px 0;
      font-size: 12.5px;
      color: var(--text-secondary);
      line-height: 1.55;
    }
    .empty-flow {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      justify-content: center;
      font-family: var(--mono);
      font-size: 11.5px;
    }
    .empty-flow code {
      padding: 4px 8px;
      border-radius: 7px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
      color: var(--accent);
    }
    .empty-flow span { color: var(--text-tertiary); }

    .console-dock {
      flex: 1 1 auto;
      min-height: 180px;
      display: flex;
      gap: 0;
      min-width: 0;
    }
    #specPanel {
      flex: 0 0 50%;
      min-width: 260px;
    }
    #telemetryPanel {
      flex: 1 1 auto;
      min-width: 260px;
    }

    .panel {
      background: var(--bg-panel);
      border: 1px solid var(--border-panel);
      border-radius: 14px;
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border-subtle);
      flex-shrink: 0;
    }
    .panel-title-group {
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 0;
    }
    .panel-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
    }
    .panel-subtitle {
      font-family: var(--mono);
      font-size: 11px;
      color: var(--text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .panel-subtitle.italic {
      font-family: var(--sans);
      font-style: italic;
    }
    .panel-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }

    .mini-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 7px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
      font-family: var(--mono);
      font-size: 10.5px;
      font-weight: 600;
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .mini-pill.hitl { color: var(--syn-amber); border-color: rgba(229, 169, 114, 0.3); }
    .mini-pill.afk { color: var(--accent); border-color: rgba(163, 213, 245, 0.28); }
    .mini-pill.warn { color: var(--syn-rose); border-color: rgba(226, 120, 120, 0.35); }
    .mini-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 7px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
      color: var(--text-primary);
      font-family: var(--mono);
      font-size: 10.5px;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .mini-btn:hover {
      background: var(--bg-card-hover);
      border-color: var(--border-hover);
    }
    .mini-btn.active {
      background: rgba(163, 213, 245, 0.14);
      color: var(--accent);
      border-color: rgba(163, 213, 245, 0.35);
    }

    .panel-body {
      flex: 1;
      overflow-y: auto;
      padding: 12px 14px;
      font-family: var(--mono);
      font-size: 11.5px;
      line-height: 1.55;
      color: var(--text-primary);
    }

    .spec-meta {
      display: grid;
      grid-template-columns: 92px minmax(0, 1fr);
      gap: 4px 10px;
      margin-bottom: 12px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .spec-k { color: var(--syn-lilac); }
    .spec-v { color: var(--text-primary); word-break: break-word; }
    .spec-v.mint { color: var(--syn-mint); }
    .spec-v.amber { color: var(--syn-amber); }
    .spec-v.accent { color: var(--accent); }
    .spec-v.rose { color: var(--syn-rose); }
    .spec-v.muted { color: var(--text-secondary); }

    .dep-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-bottom: 8px;
    }
    .dep-label {
      color: var(--text-secondary);
      font-size: 11px;
      min-width: 78px;
    }
    .dep-chip {
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
      color: var(--accent);
      font-family: var(--mono);
      font-size: 11px;
      cursor: pointer;
    }
    .dep-chip:hover {
      background: var(--bg-card-hover);
      border-color: var(--accent);
    }

    .spec-section-label {
      font-size: 10.5px;
      color: var(--text-tertiary);
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin: 10px 0 6px 0;
    }
    .chk-list {
      list-style: none;
      margin: 0 0 10px 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .chk-list li {
      display: flex;
      gap: 8px;
      align-items: flex-start;
    }
    .chk-mark { font-weight: 700; color: #7a7a84; flex-shrink: 0; }
    .chk-mark.done { color: var(--syn-mint); }
    .spec-md {
      margin: 0;
      padding: 10px 12px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      color: #c8c8d0;
      font-family: var(--mono);
      font-size: 11px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .phase-stepper {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 5px;
      margin-bottom: 10px;
    }
    .phase-step {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 8px;
      border-radius: 7px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
      font-size: 10.5px;
      color: var(--text-tertiary);
    }
    .phase-step.done {
      color: var(--syn-mint);
      border-color: rgba(126, 200, 160, 0.28);
    }
    .phase-step.active {
      color: var(--accent-ink);
      background: var(--accent);
      border-color: var(--accent);
      font-weight: 600;
    }
    .phase-step.failed {
      color: var(--syn-rose);
      border-color: rgba(226, 120, 120, 0.4);
      background: rgba(226, 120, 120, 0.12);
    }
    .phase-arrow {
      color: var(--text-tertiary);
      font-size: 10px;
    }

    .sz-wrap {
      margin-bottom: 10px;
    }
    .sz-track {
      width: 100%;
      height: 5px;
      border-radius: 99px;
      background: #252529;
      overflow: hidden;
    }
    .sz-fill {
      height: 100%;
      border-radius: 99px;
      background: var(--accent);
      transition: width 200ms ease;
    }
    .sz-fill.exceeded { background: var(--syn-rose); }

    .log-stream {
      display: flex;
      flex-direction: column;
      gap: 5px;
      padding: 10px 12px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
    }
    .log-line {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      font-family: var(--mono);
      font-size: 11px;
      line-height: 1.45;
      word-break: break-word;
    }
    .log-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      margin-top: 5px;
      flex-shrink: 0;
      background: var(--text-tertiary);
    }
    .log-dot.accent { background: var(--accent); }
    .log-dot.mint { background: var(--syn-mint); }
    .log-dot.rose { background: var(--syn-rose); }
    .log-dot.amber { background: var(--syn-amber); }
    .log-ts {
      color: var(--syn-lilac);
      flex-shrink: 0;
    }
    .log-msg { color: #d4d4dc; }

    .sidebar {
      flex: 0 0 288px;
      width: 288px;
      min-width: 230px;
      max-width: 480px;
      background: var(--bg-panel);
      border: 1px solid var(--border-panel);
      border-radius: 16px;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow: hidden;
    }

    .search-wrap {
      padding: 12px;
      border-bottom: 1px solid var(--border-subtle);
      flex-shrink: 0;
    }
    .search-box {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 10px;
      height: 36px;
      background: var(--bg-input);
      border: 1px solid #2a2a2e;
      border-radius: 10px;
      transition: border-color 120ms ease;
    }
    .search-box:focus-within { border-color: var(--border-hover); }
    .search-box svg { color: var(--text-tertiary); flex-shrink: 0; }
    .search-input {
      width: 100%;
      background: transparent;
      border: none;
      color: var(--text-primary);
      font-family: var(--sans);
      font-size: 12.5px;
      outline: none;
    }
    .search-input::placeholder { color: var(--text-tertiary); }

    .sidebar-scroll {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .side-section {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    #overviewList, #agentList, #ticketList {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .side-label {
      font-size: 11px;
      font-weight: 500;
      color: #6f6f78;
      padding: 0 2px;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .side-card {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 9px 11px;
      background: var(--bg-card);
      border: 1px solid #2b2b30;
      border-radius: 10px;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .side-card.clickable {
      cursor: pointer;
      width: 100%;
      text-align: left;
      color: inherit;
      font-family: inherit;
    }
    .side-card.clickable:hover {
      background: var(--bg-card-hover);
      border-color: var(--border-hover);
    }
    .side-card.selected {
      background: var(--bg-card-hover);
      border-color: var(--accent);
    }
    .side-card.alert {
      border-color: rgba(226, 120, 120, 0.45);
      background: rgba(226, 120, 120, 0.08);
    }

    .card-left {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }
    .card-icon {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      background: #17171a;
      border: 1px solid #29292f;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: var(--text-secondary);
      flex-shrink: 0;
    }
    .card-text {
      display: flex;
      flex-direction: column;
      min-width: 0;
    }
    .card-name {
      font-size: 12.5px;
      font-weight: 500;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .card-sub {
      font-family: var(--mono);
      font-size: 10px;
      color: var(--text-tertiary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .card-val {
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--text-secondary);
      white-space: nowrap;
      flex-shrink: 0;
    }
    .card-val.accent { color: var(--accent); }
    .card-val.mint { color: var(--syn-mint); }
    .card-val.amber { color: var(--syn-amber); }
    .card-val.rose { color: var(--syn-rose); }

    .st-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
    }
    .st-tag {
      font-family: var(--mono);
      font-size: 10px;
      color: var(--text-secondary);
      padding: 2px 6px;
      border-radius: 6px;
      background: #161619;
      border: 1px solid #28282d;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .agent-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #4e4e57;
    }
    .agent-dot.active {
      background: var(--accent);
      box-shadow: 0 0 8px rgba(163, 213, 245, 0.7);
    }
    .agent-model {
      font-family: var(--mono);
      font-size: 9.5px;
      color: var(--text-tertiary);
      padding: 1px 5px;
      border-radius: 5px;
      background: #161619;
      border: 1px solid #28282d;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .agent-status {
      font-family: var(--mono);
      font-size: 10.5px;
      color: #6f6f78;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 96px;
      flex-shrink: 0;
    }
    .agent-status.active {
      color: var(--accent);
    }
    .agent-card-multi {
      flex-direction: column;
      align-items: stretch;
      gap: 0;
      padding: 9px 11px 7px 11px;
    }
    .agent-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      width: 100%;
    }
    .agent-count-pill {
      font-family: var(--mono);
      font-size: 10px;
      font-weight: 600;
      color: var(--accent);
      background: rgba(163, 213, 245, 0.14);
      border: 1px solid rgba(163, 213, 245, 0.34);
      padding: 1px 7px;
      border-radius: 99px;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .agent-runs {
      display: flex;
      flex-direction: column;
      gap: 3px;
      margin-top: 8px;
      padding-top: 7px;
      padding-left: 12px;
      border-top: 1px solid var(--border-subtle);
    }
    .agent-runs.scrollable {
      max-height: 112px;
      overflow-y: auto;
      padding-right: 3px;
    }
    .agent-run-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      width: 100%;
      padding: 4px 7px;
      border-radius: 6px;
      background: transparent;
      border: 1px solid transparent;
      color: var(--text-primary);
      font-family: var(--mono);
      font-size: 10.5px;
      cursor: pointer;
      text-align: left;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .agent-run-row:hover {
      background: var(--bg-card-hover);
      border-color: var(--border-hover);
    }
    .agent-run-row.selected {
      background: rgba(163, 213, 245, 0.12);
      border-color: rgba(163, 213, 245, 0.45);
    }
    .agent-run-id {
      color: var(--accent);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
      flex: 1;
    }
    .agent-run-meta {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      font-size: 10px;
      color: var(--text-secondary);
      white-space: nowrap;
    }
    .agent-run-sz.exceeded {
      color: var(--syn-rose);
    }

    .tab-group {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px;
      border-radius: 8px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
    }
    .tab-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 6px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--text-secondary);
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .tab-btn:hover { color: var(--text-primary); }
    .tab-btn.active {
      background: var(--bg-card);
      border-color: var(--border-card);
      color: var(--text-primary);
    }
    .tab-count {
      font-family: var(--mono);
      font-size: 10px;
      padding: 0 5px;
      border-radius: 99px;
      background: rgba(163, 213, 245, 0.14);
      color: var(--accent);
    }

    .ev-section { margin-bottom: 14px; }
    .ev-card {
      padding: 10px 11px;
      border-radius: 10px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      margin-bottom: 8px;
    }
    .ev-commit-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 5px;
      flex-wrap: wrap;
    }
    .ev-sha-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 6px;
      background: rgba(163, 213, 245, 0.12);
      border: 1px solid rgba(163, 213, 245, 0.3);
      color: var(--accent);
      font-family: var(--mono);
      font-size: 10.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .ev-sha-btn:hover { background: rgba(163, 213, 245, 0.22); }
    .ev-diff-pill {
      font-family: var(--mono);
      font-size: 10.5px;
      display: inline-flex;
      gap: 6px;
      padding: 2px 7px;
      border-radius: 6px;
      background: var(--bg-card);
      border: 1px solid var(--border-card);
    }
    .ev-add { color: var(--syn-mint); }
    .ev-del { color: var(--syn-rose); }
    .ev-subject {
      font-family: var(--sans);
      font-size: 12px;
      font-weight: 500;
      color: var(--text-primary);
      margin-bottom: 4px;
      word-break: break-word;
    }
    .ev-meta {
      font-family: var(--mono);
      font-size: 10.5px;
      color: var(--text-secondary);
      margin-bottom: 6px;
    }
    .ev-trailers {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-bottom: 6px;
    }
    .ev-trailer {
      font-family: var(--mono);
      font-size: 10px;
      padding: 2px 7px;
      border-radius: 6px;
      border: 1px solid var(--border-card);
      background: var(--bg-card);
      color: var(--text-secondary);
      word-break: break-word;
    }
    .ev-trailer.mint {
      color: var(--syn-mint);
      border-color: rgba(126, 200, 160, 0.3);
      background: rgba(126, 200, 160, 0.08);
    }
    .ev-trailer.lilac {
      color: var(--syn-lilac);
      border-color: rgba(183, 156, 247, 0.32);
      background: rgba(183, 156, 247, 0.08);
    }
    .ev-trailer.accent {
      color: var(--accent);
      border-color: rgba(163, 213, 245, 0.3);
      background: rgba(163, 213, 245, 0.08);
    }
    .ev-files { margin-top: 4px; }
    .ev-files summary {
      cursor: pointer;
      font-family: var(--mono);
      font-size: 10.5px;
      color: var(--text-secondary);
      user-select: none;
    }
    .ev-file-list {
      margin-top: 6px;
      display: flex;
      flex-direction: column;
      gap: 3px;
      max-height: 150px;
      overflow-y: auto;
    }
    .ev-file-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-family: var(--mono);
      font-size: 10.5px;
      padding: 2px 6px;
      border-radius: 5px;
      background: rgba(255, 255, 255, 0.02);
    }
    .ev-file-path {
      color: #c8c8d0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .ev-file-stat {
      flex-shrink: 0;
      display: inline-flex;
      gap: 5px;
    }
    .ev-proof-link {
      color: var(--accent);
      text-decoration: none;
    }
    .ev-proof-link:hover { text-decoration: underline; }
    .ev-gallery {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
      gap: 8px;
    }
    .ev-thumb {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px;
      border-radius: 9px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
      cursor: pointer;
      text-align: left;
      color: inherit;
      transition: border-color 120ms ease, transform 120ms ease;
    }
    .ev-thumb:hover {
      border-color: var(--accent);
      transform: translateY(-1px);
    }
    .ev-thumb img {
      width: 100%;
      height: 84px;
      object-fit: cover;
      border-radius: 6px;
      background: #0c0c0e;
      display: block;
    }
    .ev-thumb-name {
      font-family: var(--mono);
      font-size: 10px;
      color: var(--text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .lightbox {
      position: fixed;
      inset: 0;
      z-index: 1000;
      background: rgba(8, 8, 10, 0.88);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .lightbox.open { display: flex; }
    .lightbox-inner {
      max-width: 92vw;
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      gap: 10px;
      align-items: center;
    }
    .lightbox-inner img {
      max-width: 90vw;
      max-height: 80vh;
      border-radius: 10px;
      border: 1px solid var(--border-panel);
      background: #0c0c0e;
      box-shadow: 0 20px 60px rgba(0, 0, 0, 0.65);
    }
    .lightbox-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: 100%;
      font-family: var(--mono);
      font-size: 11.5px;
      color: var(--text-secondary);
    }

    .muted-placeholder {
      color: var(--text-tertiary);
      font-family: var(--sans);
      font-size: 12px;
      padding: 16px 4px;
    }

    @media (max-width: 899px) {
      html, body { overflow: auto; }
      .studio {
        flex-direction: column;
        gap: 12px;
        height: auto;
        min-height: 100vh;
      }
      .main-col { gap: 12px; }
      .splitter { display: none; }
      .canvas-shell {
        flex: none !important;
        height: 420px;
        min-height: 360px;
      }
      .console-dock {
        flex-direction: column;
        gap: 12px;
        flex: none !important;
      }
      #specPanel, #telemetryPanel {
        flex: none !important;
        width: 100% !important;
        min-width: 0;
        min-height: 240px;
      }
      .sidebar {
        flex: none !important;
        width: 100% !important;
        max-width: none;
        max-height: 460px;
      }
    }
  </style>
</head>
<body>
  <div class="studio" id="studioRoot">
    <div class="main-col" id="mainCol">
      <section class="canvas-shell" id="canvasShell">
        <div class="toolbar-tl">
          <div class="pill-bar">
            <button class="icon-btn brand-btn" id="btnBrand" title="Agents Workflow DAG Studio" aria-label="Project overview">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="12" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M8.7 10.7 15.3 7.3"/><path d="M8.7 13.3 15.3 16.7"/></svg>
            </button>
            <span class="pill-sep"></span>
            <button class="icon-btn" id="btnCritical" title="Toggle Critical Path Focus" aria-label="Toggle Critical Path">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            </button>
            <button class="icon-btn" id="btnFocusChain" title="Focus Selected Chain (Ancestors &amp; Descendants)" aria-label="Toggle Focus Chain">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="2.5"/><circle cx="12" cy="12" r="2.5"/><circle cx="19" cy="12" r="2.5"/><line x1="7.5" y1="12" x2="9.5" y2="12"/><line x1="14.5" y1="12" x2="16.5" y2="12"/></svg>
            </button>
            <button class="icon-btn" id="btnZoomIn" title="Zoom In" aria-label="Zoom In">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <button class="icon-btn" id="btnZoomOut" title="Zoom Out" aria-label="Zoom Out">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
            </button>
            <button class="icon-btn" id="btnFit" title="Fit View" aria-label="Fit View">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>
            </button>
            <button class="icon-btn" id="btnReset" title="Reset View & Filters" aria-label="Reset View">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
            </button>
          </div>
          <div class="toolbar-selects">
            <div class="source-pill">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>
              <select class="source-select" id="sourceSelect" aria-label="Graph source"></select>
              <svg class="source-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
            <div class="source-pill">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              <select class="source-select" id="specSelect" aria-label="Spec filter"></select>
              <svg class="source-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
            </div>
          </div>
        </div>

        <div class="toolbar-tr">
          <div class="pill-bar">
            <button class="icon-btn" id="btnPause" title="Pause Live Polling" aria-label="Pause or resume polling">
              <svg id="iconPause" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
            </button>
            <button class="icon-btn" id="btnRefresh" title="Refresh Now" aria-label="Refresh">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>
            </button>
            <button class="live-pill" id="livePill" title="Toggle live polling">
              <span class="live-dot"></span>
              <span id="liveLabel">Live · 0%</span>
            </button>
          </div>
        </div>

        <div class="canvas-viewport" id="canvasViewport"></div>
        <div class="filter-dock" id="filterDock"></div>
      </section>

      <div class="splitter splitter-h" id="splitterH" role="separator" aria-orientation="horizontal" aria-label="Resize canvas and console"></div>

      <section class="console-dock" id="consoleDock">
        <div class="panel" id="specPanel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">Ticket Spec</span>
              <span class="panel-subtitle" id="specTicketId">—</span>
            </div>
            <div class="panel-actions" id="specActions"></div>
          </div>
          <div class="panel-body" id="specBody">
            <div class="muted-placeholder">Select a ticket node to inspect its specification.</div>
          </div>
        </div>

        <div class="splitter splitter-v" id="splitterConsole" role="separator" aria-orientation="vertical" aria-label="Resize spec and telemetry panels"></div>

        <div class="panel" id="telemetryPanel">
          <div class="panel-header">
            <div class="panel-title-group">
              <div class="tab-group" role="tablist">
                <button class="tab-btn active" id="tabTelemetry" data-right-tab="telemetry" role="tab" aria-selected="true">Telemetry</button>
                <button class="tab-btn" id="tabEvidence" data-right-tab="evidence" role="tab" aria-selected="false">Evidence<span class="tab-count" id="evidenceTabCount" style="display:none">0</span></button>
              </div>
              <span class="panel-subtitle italic" id="telemetryPhase">idle</span>
            </div>
            <div class="panel-actions" id="telemetryBadges"></div>
          </div>
          <div class="panel-body" id="telemetryBody">
            <div class="muted-placeholder">Waiting for ticket execution telemetry.</div>
          </div>
        </div>
      </section>
    </div>

    <div class="splitter splitter-v" id="splitterSidebar" role="separator" aria-orientation="vertical" aria-label="Resize sidebar"></div>

    <aside class="sidebar" id="sidebarPanel">
      <div class="search-wrap">
        <div class="search-box">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input class="search-input" id="searchInput" type="text" placeholder="Search tickets..." autocomplete="off" />
        </div>
      </div>
      <div class="sidebar-scroll">
        <div class="side-section">
          <div class="side-label"><span>Overview</span><span id="projectTag"></span></div>
          <div id="overviewList"></div>
        </div>
        <div class="side-section">
          <div class="side-label"><span>Agents</span><span id="agentCountLabel">0 active</span></div>
          <div id="agentList"></div>
        </div>
        <div class="side-section">
          <div class="side-label"><span>Tickets</span><span id="ticketCountLabel">0</span></div>
          <div id="ticketList"></div>
        </div>
      </div>
    </aside>
  </div>

  <div class="lightbox" id="lightboxModal" role="dialog" aria-modal="true" aria-label="Evidence screenshot preview">
    <div class="lightbox-inner">
      <img id="lightboxImg" src="" alt="" />
      <div class="lightbox-bar">
        <span id="lightboxCaption"></span>
        <button class="mini-btn" id="lightboxClose">Close (Esc)</button>
      </div>
    </div>
  </div>

  <script>
    const STATUS_COLORS = {
      'done': '#7ec8a0',
      'verified': '#7ec8a0',
      'in-progress': '#a3d5f5',
      'in-review': '#b79cf7',
      'ready-for-agent': '#d4d4dc',
      'todo': '#d4d4dc',
      'blocked': '#6f6f78',
      'failed': '#e27878'
    };

    const PHASES = ['worktree-up', 'implementer', 'tester', 'reviewer', 'merger', 'done'];
    const LAYOUT_STORAGE_KEY = 'aw_dashboard_layout_v1';

    const uiState = {
      data: null,
      selectedId: null,
      selectedSource: 'current',
      selectedSpec: 'all',
      specMode: 'parsed',
      rightTab: 'telemetry',
      lastSourcesSignature: '',
      lastSpecsSignature: '',
      highlightCritical: false,
      focusChain: false,
      statusFilter: 'all',
      searchQuery: '',
      paused: false,
      offline: false,
      timerId: null,
      zoom: 1,
      panX: 0,
      panY: 0,
      hasFitted: false,
      nodePositions: new Map(),
      graphBounds: { minX: 0, minY: 0, maxX: 640, maxY: 320 }
    };

    function escapeHtml(text) {
      if (text === null || text === undefined) return '';
      return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function isDoneStatus(status) {
      return status === 'done' || status === 'verified';
    }

    function truncateText(text, maxLen) {
      const value = text === null || text === undefined ? '' : String(text);
      return value.length > maxLen ? value.slice(0, maxLen - 1) + '…' : value;
    }

    function formatTokensK(tokens) {
      return Math.round((Number(tokens) || 0) / 1000) + 'k';
    }

    function statusColor(status) {
      return STATUS_COLORS[status] || '#6f6f78';
    }

    function normalizeFilterBucket(status) {
      if (isDoneStatus(status)) return 'done';
      if (status === 'in-progress') return 'in-progress';
      if (status === 'in-review') return 'in-review';
      if (status === 'ready-for-agent' || status === 'todo') return 'ready';
      if (status === 'blocked' || status === 'failed') return 'blocked';
      return 'ready';
    }

    function getScopedNodes(state) {
      const allNodes = (state && state.nodes) || [];
      if (!uiState.selectedSpec || uiState.selectedSpec === 'all') {
        return allNodes;
      }
      return allNodes.filter((n) => (n.specGroup || 'standalone') === uiState.selectedSpec);
    }

    function getChainSet(nodes, startId) {
      const nodeById = new Map();
      for (const n of nodes) {
        nodeById.set(n.id, n);
      }
      const chain = new Set();
      if (!startId || !nodeById.has(startId)) {
        return chain;
      }
      chain.add(startId);

      const upQueue = [startId];
      for (let i = 0; i < upQueue.length; i += 1) {
        const cur = nodeById.get(upQueue[i]);
        if (!cur) continue;
        for (const dep of cur.blockedBy || []) {
          if (nodeById.has(dep) && !chain.has(dep)) {
            chain.add(dep);
            upQueue.push(dep);
          }
        }
      }

      const downQueue = [startId];
      for (let i = 0; i < downQueue.length; i += 1) {
        const cur = nodeById.get(downQueue[i]);
        if (!cur) continue;
        for (const next of cur.blocks || []) {
          if (nodeById.has(next) && !chain.has(next)) {
            chain.add(next);
            downQueue.push(next);
          }
        }
      }

      return chain;
    }

    function computeComponentRanks(nodes, edges) {
      const adj = new Map();
      for (const n of nodes) {
        adj.set(n.id, []);
      }
      for (const e of edges) {
        if (adj.has(e.from) && adj.has(e.to)) {
          adj.get(e.from).push(e.to);
          adj.get(e.to).push(e.from);
        }
      }

      const visited = new Set();
      const compRank = new Map();
      let nextComp = 0;

      for (const n of nodes) {
        if (visited.has(n.id)) continue;
        const queue = [n.id];
        visited.add(n.id);
        for (let i = 0; i < queue.length; i += 1) {
          const cur = queue[i];
          compRank.set(cur, nextComp);
          for (const nb of adj.get(cur) || []) {
            if (!visited.has(nb)) {
              visited.add(nb);
              queue.push(nb);
            }
          }
        }
        nextComp += 1;
      }

      return compRank;
    }

    function getVisibleDagData(state) {
      let visibleNodes = getScopedNodes(state);
      if (uiState.focusChain && uiState.selectedId && visibleNodes.some((n) => n.id === uiState.selectedId)) {
        const chainSet = getChainSet(visibleNodes, uiState.selectedId);
        visibleNodes = visibleNodes.filter((n) => chainSet.has(n.id));
      }

      const visibleSet = new Set(visibleNodes.map((n) => n.id));
      const visibleEdges = (state.edges || []).filter((e) => visibleSet.has(e.from) && visibleSet.has(e.to));

      const specOrder = new Map();
      (state.specs || []).forEach((s, idx) => {
        specOrder.set(s.id, idx);
      });

      const compRank = computeComponentRanks(visibleNodes, visibleEdges);

      const minLayer = visibleNodes.reduce((min, n) => Math.min(min, n.layer || 0), Infinity);
      const layerOffset = Number.isFinite(minLayer) ? minLayer : 0;
      const buckets = new Map();

      for (const n of visibleNodes) {
        const col = Math.max(0, (n.layer || 0) - layerOffset);
        if (!buckets.has(col)) {
          buckets.set(col, []);
        }
        buckets.get(col).push(n);
      }

      const sortedCols = Array.from(buckets.keys()).sort((a, b) => a - b);
      const layers = sortedCols.map((col) => {
        const list = buckets.get(col);
        list.sort((a, b) => {
          const sa = specOrder.has(a.specGroup || 'standalone') ? specOrder.get(a.specGroup || 'standalone') : 9999;
          const sb = specOrder.has(b.specGroup || 'standalone') ? specOrder.get(b.specGroup || 'standalone') : 9999;
          if (sa !== sb) return sa - sb;
          const ca = compRank.get(a.id) ?? 9999;
          const cb = compRank.get(b.id) ?? 9999;
          if (ca !== cb) return ca - cb;
          return a.id.localeCompare(b.id);
        });
        return {
          layer: col,
          ticketIds: list.map((n) => n.id)
        };
      });

      return { nodes: visibleNodes, edges: visibleEdges, layers };
    }

    function nodeMatchesFilter(node) {
      if (uiState.statusFilter !== 'all' && normalizeFilterBucket(node.effectiveStatus) !== uiState.statusFilter) {
        return false;
      }
      if (uiState.searchQuery) {
        const q = uiState.searchQuery.toLowerCase();
        const hay = (node.id + ' ' + node.title + ' ' + node.effectiveStatus + ' ' + node.mode + ' ' + (node.specGroup || '')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }

    function statusSvgIcon(status, strokeColor) {
      const s = 'fill="none" stroke="' + strokeColor + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';
      if (isDoneStatus(status)) {
        return '<path ' + s + ' d="M-6 0.5 L-2 4.5 L6.5 -4.5" />';
      }
      if (status === 'in-progress') {
        return '<polygon ' + s + ' points="1 -7 -5 1 0 1 -1 7 5 -1 0 -1 1 -7" />';
      }
      if (status === 'in-review') {
        return '<path ' + s + ' d="M-7 0 C-5 -4.5 5 -4.5 7 0 C5 4.5 -5 4.5 -7 0 Z" /><circle cx="0" cy="0" r="2.2" ' + s + ' />';
      }
      if (status === 'blocked') {
        return '<rect x="-5" y="-1" width="10" height="7" rx="1.8" ' + s + ' /><path ' + s + ' d="M-3 -1 V-3.5 A3 3 0 0 1 3 -3.5 V-1" />';
      }
      if (status === 'failed') {
        return '<path ' + s + ' d="M0 -6.5 L6.5 5.5 H-6.5 Z" /><line x1="0" y1="-2" x2="0" y2="1.5" ' + s + ' /><circle cx="0" cy="3.8" r="0.6" fill="' + strokeColor + '" />';
      }
      return '<polygon ' + s + ' points="-3.5 -5 5.5 0 -3.5 5 -3.5 -5" />';
    }

    function applyViewportTransform() {
      const g = document.getElementById('dagViewport');
      if (g) {
        g.setAttribute('transform', 'translate(' + uiState.panX.toFixed(1) + ',' + uiState.panY.toFixed(1) + ') scale(' + uiState.zoom.toFixed(3) + ')');
      }
      const svg = document.getElementById('dagSvg');
      if (svg) {
        svg.classList.toggle('zoom-compact', uiState.zoom < 0.65);
      }
    }

    function fitView() {
      const viewport = document.getElementById('canvasViewport');
      if (!viewport) return;
      const rect = viewport.getBoundingClientRect();
      const b = uiState.graphBounds;
      const gw = Math.max(220, b.maxX - b.minX);
      const gh = Math.max(160, b.maxY - b.minY);
      const padX = 56;
      const padY = 68;
      const availW = Math.max(180, rect.width - padX * 2);
      const availH = Math.max(140, rect.height - padY * 2);
      const scale = Math.min(1.15, Math.max(0.35, Math.min(availW / gw, availH / gh)));
      uiState.zoom = scale;
      uiState.panX = (rect.width - gw * scale) / 2 - b.minX * scale;
      uiState.panY = (rect.height - gh * scale) / 2 - b.minY * scale;
      uiState.hasFitted = true;
      applyViewportTransform();
    }

    function centerOnNode(ticketId) {
      const pos = uiState.nodePositions.get(ticketId);
      const viewport = document.getElementById('canvasViewport');
      if (!pos || !viewport) return;
      const rect = viewport.getBoundingClientRect();
      uiState.panX = rect.width * 0.5 - pos.cx * uiState.zoom;
      uiState.panY = rect.height * 0.48 - pos.cy * uiState.zoom;
      applyViewportTransform();
    }

    function ensureSelection(state) {
      const scopedNodes = getScopedNodes(state);
      if (scopedNodes.length === 0) {
        uiState.selectedId = null;
        return;
      }
      if (uiState.selectedId && scopedNodes.some((n) => n.id === uiState.selectedId)) {
        return;
      }
      const active = scopedNodes.find((n) => n.effectiveStatus === 'in-progress')
        || scopedNodes.find((n) => n.effectiveStatus === 'in-review')
        || scopedNodes.find((n) => n.onCriticalPath)
        || scopedNodes[0];
      uiState.selectedId = active ? active.id : null;
    }

    function renderControls(state) {
      const scopedNodes = getScopedNodes(state);
      const scopedDone = scopedNodes.filter((n) => isDoneStatus(n.effectiveStatus)).length;
      const scopedPct = scopedNodes.length > 0 ? Math.round((scopedDone / scopedNodes.length) * 100) : 0;

      const select = document.getElementById('sourceSelect');
      const sources = Array.isArray(state.sources) ? state.sources : [];
      const sig = sources.map((s) => s.id + '::' + s.label).join('||');
      if (sig !== uiState.lastSourcesSignature) {
        uiState.lastSourcesSignature = sig;
        select.innerHTML = sources
          .map((s) => '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(s.label) + '</option>')
          .join('');
      }
      const nextSource = state.activeSource || 'current';
      uiState.selectedSource = nextSource;
      if (select.value !== nextSource) {
        select.value = nextSource;
      }

      const specSelect = document.getElementById('specSelect');
      const specs = Array.isArray(state.specs) ? state.specs : [];
      const totalCount = (state.nodes || []).length;
      const specSig = totalCount + '||' + specs.map((s) => s.id + ':' + s.count + ':' + s.doneCount).join('||');
      if (specSig !== uiState.lastSpecsSignature) {
        uiState.lastSpecsSignature = specSig;
        const options = ['<option value="all">All Specs (' + totalCount + ')</option>'];
        for (const sp of specs) {
          options.push('<option value="' + escapeHtml(sp.id) + '">' + escapeHtml(sp.label) + ' (' + sp.count + ')</option>');
        }
        specSelect.innerHTML = options.join('');
      }
      if (uiState.selectedSpec !== 'all' && !specs.some((s) => s.id === uiState.selectedSpec)) {
        uiState.selectedSpec = 'all';
      }
      if (specSelect.value !== uiState.selectedSpec) {
        specSelect.value = uiState.selectedSpec;
      }

      document.getElementById('btnBrand').title = state.project.name + ' · ' + state.project.defaultTemplate;
      document.getElementById('btnCritical').classList.toggle('active', uiState.highlightCritical);
      document.getElementById('btnFocusChain').classList.toggle('active', uiState.focusChain);

      const livePill = document.getElementById('livePill');
      const liveLabel = document.getElementById('liveLabel');
      const pauseBtn = document.getElementById('btnPause');
      if (uiState.offline) {
        livePill.className = 'live-pill offline';
        liveLabel.textContent = 'Offline';
      } else if (uiState.paused) {
        livePill.className = 'live-pill paused';
        liveLabel.textContent = 'Paused · ' + scopedPct + '%';
      } else {
        livePill.className = 'live-pill';
        liveLabel.textContent = 'Live · ' + scopedPct + '%';
      }

      pauseBtn.title = uiState.paused ? 'Resume Live Polling' : 'Pause Live Polling';
      pauseBtn.innerHTML = uiState.paused
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4"/></svg>'
        : '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
    }

    function renderFilterDock(state) {
      const nodes = getScopedNodes(state);
      const counts = { all: nodes.length, done: 0, 'in-progress': 0, 'in-review': 0, ready: 0, blocked: 0 };
      for (const n of nodes) {
        counts[normalizeFilterBucket(n.effectiveStatus)] += 1;
      }

      const items = [
        {
          id: 'all',
          label: 'All Tickets',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>'
        },
        {
          id: 'done',
          label: 'Done / Verified',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7ec8a0" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        },
        {
          id: 'in-progress',
          label: 'In Progress',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#a3d5f5" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
        },
        {
          id: 'in-review',
          label: 'In Review',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#b79cf7" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/></svg>'
        },
        {
          id: 'ready',
          label: 'Ready',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#d4d4dc" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polygon points="10 8 16 12 10 16 10 8"/></svg>'
        },
        {
          id: 'blocked',
          label: 'Blocked / Failed',
          icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#e27878" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
        }
      ];

      const dock = document.getElementById('filterDock');
      dock.innerHTML = items.map((item) => {
        const active = uiState.statusFilter === item.id;
        const count = counts[item.id] || 0;
        return '<button class="dock-btn' + (active ? ' active' : '') + '" data-filter="' + item.id + '" title="' + item.label + ' (' + count + ')">' +
          item.icon +
          (count > 0 ? '<span class="dock-count">' + count + '</span>' : '') +
          '</button>';
      }).join('');

      dock.querySelectorAll('[data-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.getAttribute('data-filter');
          uiState.statusFilter = uiState.statusFilter === val && val !== 'all' ? 'all' : val;
          renderAll();
        });
      });
    }

    function renderDag(state) {
      const viewport = document.getElementById('canvasViewport');
      const dagData = getVisibleDagData(state);
      const visibleNodes = dagData.nodes;
      const visibleEdges = dagData.edges;
      const layers = dagData.layers;

      if (!visibleNodes || visibleNodes.length === 0) {
        viewport.innerHTML =
          '<div class="empty-state">' +
          '<div class="empty-card">' +
          '<h2>No Vertical-Slice Tickets Found</h2>' +
          '<p>Directory <code>' + escapeHtml(state.project.ticketsDir) + '</code> does not contain matching ticket files yet. Create your plan and decompose it into DAG tickets to monitor execution live.</p>' +
          '<div class="empty-flow"><code>/aw-grill-me</code><span>&rarr;</span><code>/aw-to-spec</code><span>&rarr;</span><code>/aw-to-tickets</code></div>' +
          '</div></div>';
        return;
      }

      const R = 24;
      const R_OUTER = 28;
      const colStep = 210;
      const rowStep = 108;

      const nodeById = new Map();
      for (const n of visibleNodes) {
        nodeById.set(n.id, n);
      }

      let maxRows = 1;
      for (const group of layers) {
        maxRows = Math.max(maxRows, group.ticketIds.length);
      }
      const totalHeight = Math.max(1, maxRows - 1) * rowStep;

      const positions = new Map();
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      layers.forEach((group, colIdx) => {
        const colHeight = Math.max(0, group.ticketIds.length - 1) * rowStep;
        const startY = (totalHeight - colHeight) / 2;
        group.ticketIds.forEach((tid, rowIdx) => {
          const cx = colIdx * colStep;
          const cy = startY + rowIdx * rowStep;
          positions.set(tid, { cx, cy });
          minX = Math.min(minX, cx - 80);
          minY = Math.min(minY, cy - R_OUTER - 4);
          maxX = Math.max(maxX, cx + 80);
          maxY = Math.max(maxY, cy + 68);
        });
      });

      uiState.nodePositions = positions;
      uiState.graphBounds = { minX, minY, maxX, maxY };

      const hasInProgress = visibleNodes.some((n) => n.effectiveStatus === 'in-progress');
      const fallbackHeroId = !hasInProgress && layers[0] && layers[0].ticketIds[0] ? layers[0].ticketIds[0] : null;
      const compactCls = uiState.zoom < 0.65 ? ' zoom-compact' : '';

      const svgParts = [];
      svgParts.push('<svg class="dag-svg' + compactCls + '" id="dagSvg">');
      svgParts.push('<g id="dagViewport" transform="translate(' + uiState.panX.toFixed(1) + ',' + uiState.panY.toFixed(1) + ') scale(' + uiState.zoom.toFixed(3) + ')">');

      const edgePills = [];
      for (const edge of visibleEdges) {
        const fromPos = positions.get(edge.from);
        const toPos = positions.get(edge.to);
        if (!fromPos || !toPos) continue;
        const fromNode = nodeById.get(edge.from);
        const toNode = nodeById.get(edge.to);

        const x1 = fromPos.cx + R + 5;
        const y1 = fromPos.cy;
        const x2 = toPos.cx - R - 5;
        const y2 = toPos.cy;
        const mx = (x1 + x2) / 2;
        const d = 'M ' + x1 + ' ' + y1 + ' C ' + mx + ' ' + y1 + ', ' + mx + ' ' + y2 + ', ' + x2 + ' ' + y2;

        const connectedToSelected = uiState.selectedId && (edge.from === uiState.selectedId || edge.to === uiState.selectedId);
        const isAccent = edge.onCriticalPath || connectedToSelected;
        const filterActive = uiState.statusFilter !== 'all' || Boolean(uiState.searchQuery);
        const matchesFilter = (!filterActive) || (fromNode && nodeMatchesFilter(fromNode)) || (toNode && nodeMatchesFilter(toNode));
        const isDim = (uiState.highlightCritical && !edge.onCriticalPath) || !matchesFilter;

        const cls = 'edge-path' + (isAccent ? ' accent' : '') + (isDim ? ' dimmed' : '');
        svgParts.push('<path class="' + cls + '" d="' + d + '" />');

        let pillText = '';
        if (toNode && toNode.mode === 'hitl') {
          pillText = 'HITL';
        } else if (toNode && toNode.effectiveStatus === 'blocked') {
          pillText = 'blocked';
        } else if (edge.onCriticalPath) {
          pillText = 'critical';
        }

        if (pillText) {
          const px = 0.5 * (x1 + x2);
          const py = 0.5 * (y1 + y2);
          edgePills.push({ x: px, y: py, text: pillText, dimmed: isDim, accent: isAccent });
        }
      }

      for (const pill of edgePills) {
        const w = Math.max(44, pill.text.length * 6.5 + 16);
        const h = 20;
        const stroke = pill.accent ? 'rgba(163,213,245,0.45)' : '#323237';
        const textFill = pill.accent ? '#a3d5f5' : '#a8a8b2';
        svgParts.push(
          '<g class="edge-pill-group' + (pill.dimmed ? ' dimmed' : '') + '">' +
          '<rect x="' + (pill.x - w / 2).toFixed(1) + '" y="' + (pill.y - h / 2).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h + '" rx="10" fill="#1a1a1d" stroke="' + stroke + '" stroke-width="1" />' +
          '<text x="' + pill.x.toFixed(1) + '" y="' + (pill.y + 3.5).toFixed(1) + '" text-anchor="middle" fill="' + textFill + '" font-family="ui-monospace, monospace" font-size="10">' + escapeHtml(pill.text) + '</text>' +
          '</g>'
        );
      }

      for (const node of visibleNodes) {
        const pos = positions.get(node.id);
        if (!pos) continue;
        const stColor = statusColor(node.effectiveStatus);
        const isHero = node.effectiveStatus === 'in-progress' || node.id === fallbackHeroId;
        const isSelected = uiState.selectedId === node.id;
        const isDim = (uiState.highlightCritical && !node.onCriticalPath) || !nodeMatchesFilter(node);

        const circleFill = isHero ? '#a3d5f5' : '#202024';
        const iconStroke = isHero ? '#111214' : '#f2f2f4';
        const innerRingStroke = isSelected
          ? '#f2f2f4'
          : (isHero ? '#a3d5f5' : (uiState.highlightCritical && node.onCriticalPath ? '#a3d5f5' : stColor));
        const outerRingStroke = isSelected
          ? 'rgba(242,242,244,0.38)'
          : (isHero ? 'rgba(163,213,245,0.36)' : 'rgba(255,255,255,0.08)');

        let subtitle = node.effectiveStatus + ' · ' + node.mode.toUpperCase();
        if (node.runtime) {
          const limit = node.runtime.smart_zone_limit || state.project.smartZoneLimitTokens || 100000;
          const used = Number(node.runtime.context_tokens) || 0;
          subtitle = used > 0
            ? node.runtime.phase + ' · ' + formatTokensK(used) + '/' + formatTokensK(limit)
            : node.runtime.phase + ' · ' + node.mode.toUpperCase();
        } else if (node.checklist && node.checklist.total > 0) {
          subtitle += ' · ' + node.checklist.completed + '/' + node.checklist.total;
        }

        svgParts.push('<g class="node-group' + (isDim ? ' dimmed' : '') + '" data-ticket-id="' + escapeHtml(node.id) + '" transform="translate(' + pos.cx + ',' + pos.cy + ')">');
        svgParts.push('<circle cx="0" cy="0" r="' + R_OUTER + '" fill="none" stroke="' + outerRingStroke + '" stroke-width="1.2" />');
        svgParts.push('<circle cx="0" cy="0" r="' + R + '" fill="' + circleFill + '" stroke="' + innerRingStroke + '" stroke-width="' + (isSelected ? '2' : '1.5') + '" />');
        svgParts.push(statusSvgIcon(node.effectiveStatus, iconStroke));
        if (!isHero) {
          svgParts.push('<circle cx="17" cy="17" r="4.2" fill="' + stColor + '" stroke="#121214" stroke-width="1.8" />');
        }
        svgParts.push('<text class="node-title" x="0" y="43" text-anchor="middle">' + escapeHtml(truncateText(node.title, 22)) + '</text>');
        svgParts.push('<text class="node-sub" x="0" y="58" text-anchor="middle">' + escapeHtml(truncateText(subtitle, 24)) + '</text>');
        svgParts.push('</g>');
      }

      svgParts.push('</g></svg>');
      viewport.innerHTML = svgParts.join('');

      viewport.querySelectorAll('.node-group').forEach((el) => {
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          uiState.selectedId = el.getAttribute('data-ticket-id');
          renderAll();
        });
      });

      if (!uiState.hasFitted) {
        fitView();
      }
    }

    function stripDuplicatedSpecBody(body) {
      if (!body) return '';
      const lines = String(body).split(/\\r?\\n/);
      const kept = [];
      let strippedTopHeading = false;
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!strippedTopHeading && /^#\\s+/.test(trimmed)) {
          strippedTopHeading = true;
          continue;
        }
        if (/^#{2,3}\\s+.*(?:acceptance\\s+criteria|seam\\s+tests)/i.test(trimmed)) {
          continue;
        }
        if (/^-\\s+\\[[ xX]\\]\\s+/.test(trimmed)) {
          continue;
        }
        kept.push(line);
      }
      return kept.join('\\n').replace(/\\n{3,}/g, '\\n\\n').trim();
    }

    function formatModelTag(model) {
      const m = String(model || '').toLowerCase();
      if (m.indexOf('opus') !== -1) return 'opus';
      if (m.indexOf('sonnet') !== -1) return 'sonnet';
      if (m.indexOf('haiku') !== -1) return 'haiku';
      return truncateText(model || 'default', 12);
    }

    function renderSpecPanel(state) {
      const idEl = document.getElementById('specTicketId');
      const actionsEl = document.getElementById('specActions');
      const bodyEl = document.getElementById('specBody');

      const node = (state.nodes || []).find((n) => n.id === uiState.selectedId);
      if (!node) {
        idEl.textContent = '—';
        actionsEl.innerHTML = '';
        bodyEl.innerHTML = '<div class="muted-placeholder">Select a ticket node to inspect its specification.</div>';
        return;
      }

      const isRaw = uiState.specMode === 'raw';
      idEl.textContent = node.id + ' · wave ' + node.layer;
      actionsEl.innerHTML =
        '<span class="mini-pill ' + (node.mode === 'hitl' ? 'hitl' : 'afk') + '">' + node.mode.toUpperCase() + '</span>' +
        '<button class="mini-btn' + (isRaw ? ' active' : '') + '" id="btnToggleRaw">Raw</button>' +
        '<button class="mini-btn" id="btnCopyId">Copy ID</button>';

      if (isRaw) {
        const rawText = typeof node.rawContent === 'string' && node.rawContent.length > 0
          ? node.rawContent
          : (node.body || '');
        bodyEl.innerHTML = '<pre class="spec-md">' + escapeHtml(rawText) + '</pre>';
      } else {
        const statusCls = isDoneStatus(node.effectiveStatus)
          ? 'mint'
          : (node.effectiveStatus === 'in-progress' ? 'accent' : (node.effectiveStatus === 'failed' ? 'rose' : (node.effectiveStatus === 'in-review' ? 'amber' : 'muted')));

        const blockersHtml = node.blockedBy.length > 0
          ? node.blockedBy.map((id) => '<button class="dep-chip" data-jump="' + escapeHtml(id) + '">' + escapeHtml(id) + '</button>').join('')
          : '<span class="spec-v muted">none</span>';

        const blocksHtml = node.blocks.length > 0
          ? node.blocks.map((id) => '<button class="dep-chip" data-jump="' + escapeHtml(id) + '">' + escapeHtml(id) + '</button>').join('')
          : '<span class="spec-v muted">none</span>';

        let checklistHtml = '';
        if (node.checklist && node.checklist.items.length > 0) {
          checklistHtml =
            '<div class="spec-section-label">Acceptance Criteria (' + node.checklist.completed + '/' + node.checklist.total + ')</div>' +
            '<ul class="chk-list">' +
            node.checklist.items.map((item) =>
              '<li><span class="chk-mark' + (item.done ? ' done' : '') + '">' + (item.done ? '[x]' : '[ ]') + '</span><span>' + escapeHtml(item.text) + '</span></li>'
            ).join('') +
            '</ul>';
        }

        const cleanedBody = stripDuplicatedSpecBody(node.body);

        bodyEl.innerHTML =
          '<div class="spec-meta">' +
          '<span class="spec-k">title</span><span class="spec-v">' + escapeHtml(node.title) + '</span>' +
          '<span class="spec-k">status</span><span class="spec-v ' + statusCls + '">' + escapeHtml(node.effectiveStatus) + (node.effectiveStatus !== node.status ? ' (raw: ' + escapeHtml(node.status) + ')' : '') + '</span>' +
          '<span class="spec-k">mode</span><span class="spec-v ' + (node.mode === 'hitl' ? 'amber' : 'accent') + '">' + escapeHtml(node.mode.toUpperCase()) + '</span>' +
          '<span class="spec-k">layer</span><span class="spec-v">wave ' + escapeHtml(node.layer) + '</span>' +
          '<span class="spec-k">spec</span><span class="spec-v accent">' + escapeHtml(node.spec || '—') + '</span>' +
          '</div>' +
          '<div class="dep-row"><span class="dep-label">Blocked by</span>' + blockersHtml + '</div>' +
          '<div class="dep-row"><span class="dep-label">Blocks</span>' + blocksHtml + '</div>' +
          checklistHtml +
          (cleanedBody ? '<div class="spec-section-label">Description</div><pre class="spec-md">' + escapeHtml(cleanedBody) + '</pre>' : '');
      }

      const rawBtn = document.getElementById('btnToggleRaw');
      if (rawBtn) {
        rawBtn.addEventListener('click', () => {
          uiState.specMode = uiState.specMode === 'raw' ? 'parsed' : 'raw';
          renderSpecPanel(state);
        });
      }

      const copyBtn = document.getElementById('btnCopyId');
      if (copyBtn) {
        copyBtn.addEventListener('click', () => {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(node.id).catch(() => {});
          }
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy ID'; }, 1200);
        });
      }

      bodyEl.querySelectorAll('[data-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('data-jump');
          uiState.selectedId = targetId;
          renderAll();
          centerOnNode(targetId);
        });
      });
    }

    function formatClock(isoStr) {
      if (!isoStr) return '--:--:--';
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return '--:--:--';
      return d.toTimeString().slice(0, 8);
    }

    function formatRelativeDate(isoStr) {
      if (!isoStr) return '';
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return String(isoStr);
      const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
      if (diffSec < 60 && diffSec >= 0) return diffSec + 's ago';
      const diffMin = Math.round(diffSec / 60);
      if (diffMin < 60 && diffMin >= 0) return diffMin + 'm ago';
      const diffHr = Math.round(diffMin / 60);
      if (diffHr < 24 && diffHr >= 0) return diffHr + 'h ago';
      const diffDay = Math.round(diffHr / 24);
      if (diffDay < 14 && diffDay >= 0) return diffDay + 'd ago';
      return d.toISOString().slice(0, 10);
    }

    function isSafeHttpUrl(url) {
      return typeof url === 'string' && /^https?:\/\//i.test(url.trim());
    }

    function openLightbox(url, caption) {
      const modal = document.getElementById('lightboxModal');
      const img = document.getElementById('lightboxImg');
      const cap = document.getElementById('lightboxCaption');
      if (!modal || !img || !cap) return;
      img.src = url;
      img.alt = caption || 'Evidence screenshot';
      cap.textContent = caption || '';
      modal.classList.add('open');
    }

    function closeLightbox() {
      const modal = document.getElementById('lightboxModal');
      const img = document.getElementById('lightboxImg');
      if (modal) modal.classList.remove('open');
      if (img) img.src = '';
    }

    function renderEvidenceBody(node, bodyEl) {
      const ev = (node && node.evidence) || { commits: [], proof: null, screenshots: [] };
      const commits = Array.isArray(ev.commits) ? ev.commits : [];
      const proof = ev.proof || null;
      const screenshots = Array.isArray(ev.screenshots) ? ev.screenshots : [];

      if (!proof && commits.length === 0 && screenshots.length === 0) {
        bodyEl.innerHTML = '<div class="muted-placeholder">No linked Git commits, proof.json, or screenshots found for ' + escapeHtml(node.id) + ' yet.</div>';
        return;
      }

      const parts = [];

      if (proof) {
        const verdict = proof.reviewer_verdict || '';
        const verdictCls = verdict.toUpperCase() === 'APPROVED' ? 'mint' : (verdict ? 'amber' : 'muted');
        const prHtml = proof.pr_url && isSafeHttpUrl(proof.pr_url)
          ? '<a class="ev-proof-link" href="' + escapeHtml(proof.pr_url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(proof.pr_url) + '</a>'
          : (proof.pr_url ? escapeHtml(proof.pr_url) : '—');
        parts.push(
          '<div class="ev-section">' +
          '<div class="spec-section-label">Local Proof (proof.json)</div>' +
          '<div class="ev-card">' +
          '<div class="spec-meta" style="margin-bottom:0;padding-bottom:0;border-bottom:none">' +
          (proof.commit_sha ? '<span class="spec-k">commit</span><span class="spec-v accent">' + escapeHtml(proof.commit_sha.slice(0, 12)) + '</span>' : '') +
          (proof.reviewer_verdict ? '<span class="spec-k">verdict</span><span class="spec-v ' + verdictCls + '">' + escapeHtml(verdict) + '</span>' : '') +
          (proof.verify_summary ? '<span class="spec-k">verified</span><span class="spec-v mint">' + escapeHtml(proof.verify_summary) + '</span>' : '') +
          (proof.pr_url ? '<span class="spec-k">pr</span><span class="spec-v">' + prHtml + '</span>' : '') +
          (proof.notes ? '<span class="spec-k">notes</span><span class="spec-v">' + escapeHtml(proof.notes) + '</span>' : '') +
          (proof.captured_at ? '<span class="spec-k">captured</span><span class="spec-v muted">' + escapeHtml(formatRelativeDate(proof.captured_at)) + ' (' + escapeHtml(proof.captured_at.slice(0, 19).replace('T', ' ')) + ')</span>' : '') +
          '</div></div></div>'
        );
      }

      if (screenshots.length > 0) {
        parts.push(
          '<div class="ev-section">' +
          '<div class="spec-section-label">Screenshots (' + screenshots.length + ')</div>' +
          '<div class="ev-gallery">' +
          screenshots.map((shot) =>
            '<button class="ev-thumb" data-lightbox-url="' + escapeHtml(shot.url) + '" data-lightbox-name="' + escapeHtml(shot.name) + '">' +
            '<img src="' + escapeHtml(shot.url) + '" alt="' + escapeHtml(shot.name) + '" loading="lazy" />' +
            '<span class="ev-thumb-name">' + escapeHtml(shot.name) + '</span>' +
            '</button>'
          ).join('') +
          '</div></div>'
        );
      }

      if (commits.length > 0) {
        parts.push(
          '<div class="ev-section">' +
          '<div class="spec-section-label">Linked Git Commits (' + commits.length + ')</div>' +
          commits.map((c) => {
            const tr = c.trailers || {};
            const trailerPills = [];
            if (tr.verified) {
              trailerPills.push('<span class="ev-trailer mint">Verified: ' + escapeHtml(tr.verified) + '</span>');
            }
            if (tr.reviewed) {
              trailerPills.push('<span class="ev-trailer lilac">Reviewed: ' + escapeHtml(tr.reviewed) + '</span>');
            }
            if (tr.pr) {
              trailerPills.push('<span class="ev-trailer accent">PR: ' + escapeHtml(tr.pr) + '</span>');
            }
            const files = Array.isArray(c.files) ? c.files : [];
            const fileCount = Number(c.fileCount) || files.length;
            const hasDiff = (c.totalAdded || 0) > 0 || (c.totalDeleted || 0) > 0 || fileCount > 0;
            const diffHtml = hasDiff
              ? '<span class="ev-diff-pill"><span class="ev-add">+' + (c.totalAdded || 0) + '</span><span class="ev-del">-' + (c.totalDeleted || 0) + '</span></span>'
              : '';
            const filesHtml = files.length > 0
              ? '<details class="ev-files"><summary>' + fileCount + (fileCount === 1 ? ' file changed' : ' files changed') + '</summary><div class="ev-file-list">' +
                files.map((f) =>
                  '<div class="ev-file-row">' +
                  '<span class="ev-file-path" title="' + escapeHtml(f.path) + '">' + escapeHtml(f.path) + '</span>' +
                  '<span class="ev-file-stat"><span class="ev-add">+' + (f.added || 0) + '</span><span class="ev-del">-' + (f.deleted || 0) + '</span></span>' +
                  '</div>'
                ).join('') +
                '</div></details>'
              : '';
            const relDate = formatRelativeDate(c.date);
            const isoDay = c.date ? c.date.slice(0, 10) : '';
            const metaText = (c.author || 'unknown') + (relDate ? ' · ' + relDate : '') + (isoDay && relDate !== isoDay ? ' (' + isoDay + ')' : '');

            return '<div class="ev-card">' +
              '<div class="ev-commit-head">' +
              '<button class="ev-sha-btn" data-copy-sha="' + escapeHtml(c.sha) + '" title="Copy full SHA ' + escapeHtml(c.sha) + '">' + escapeHtml(c.shortSha || c.sha.slice(0, 7)) + '</button>' +
              diffHtml +
              '</div>' +
              '<div class="ev-subject">' + escapeHtml(c.subject) + '</div>' +
              '<div class="ev-meta">' + escapeHtml(metaText) + '</div>' +
              (trailerPills.length > 0 ? '<div class="ev-trailers">' + trailerPills.join('') + '</div>' : '') +
              filesHtml +
              '</div>';
          }).join('') +
          '</div>'
        );
      }

      bodyEl.innerHTML = parts.join('');

      bodyEl.querySelectorAll('[data-copy-sha]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sha = btn.getAttribute('data-copy-sha') || '';
          const orig = btn.textContent;
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(sha).catch(() => {});
          }
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = orig; }, 1100);
        });
      });

      bodyEl.querySelectorAll('[data-lightbox-url]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openLightbox(btn.getAttribute('data-lightbox-url') || '', btn.getAttribute('data-lightbox-name') || '');
        });
      });
    }

    function renderRightPanel(state) {
      const phaseEl = document.getElementById('telemetryPhase');
      const badgesEl = document.getElementById('telemetryBadges');
      const bodyEl = document.getElementById('telemetryBody');
      const tabTel = document.getElementById('tabTelemetry');
      const tabEv = document.getElementById('tabEvidence');
      const countEl = document.getElementById('evidenceTabCount');

      const isEvidence = uiState.rightTab === 'evidence';
      tabTel.classList.toggle('active', !isEvidence);
      tabTel.setAttribute('aria-selected', String(!isEvidence));
      tabEv.classList.toggle('active', isEvidence);
      tabEv.setAttribute('aria-selected', String(isEvidence));

      const node = (state.nodes || []).find((n) => n.id === uiState.selectedId);
      if (!node) {
        countEl.style.display = 'none';
        phaseEl.textContent = 'idle';
        badgesEl.innerHTML = '';
        bodyEl.innerHTML = '<div class="muted-placeholder">Select a ticket node to view execution telemetry or evidence.</div>';
        return;
      }

      const ev = node.evidence || { commits: [], proof: null, screenshots: [] };
      const evCount = (Array.isArray(ev.commits) ? ev.commits.length : 0) + (Array.isArray(ev.screenshots) ? ev.screenshots.length : 0);
      if (evCount > 0) {
        countEl.textContent = String(evCount);
        countEl.style.display = 'inline-block';
      } else {
        countEl.style.display = 'none';
      }

      if (isEvidence) {
        const cLen = Array.isArray(ev.commits) ? ev.commits.length : 0;
        const sLen = Array.isArray(ev.screenshots) ? ev.screenshots.length : 0;
        const summaryBits = [];
        if (cLen > 0) summaryBits.push(cLen + (cLen === 1 ? ' commit' : ' commits'));
        if (sLen > 0) summaryBits.push(sLen + (sLen === 1 ? ' shot' : ' shots'));
        if (ev.proof) summaryBits.push('proof.json');
        phaseEl.textContent = summaryBits.length > 0 ? summaryBits.join(' · ') : 'empty';
        badgesEl.innerHTML = '';
        renderEvidenceBody(node, bodyEl);
        return;
      }

      const rt = node.runtime;
      const wt = node.worktree;
      const limit = (rt && rt.smart_zone_limit) || state.project.smartZoneLimitTokens || 100000;
      const used = Number(rt && rt.context_tokens) || 0;
      const pct = Math.min(100, Math.round((used / limit) * 100));
      const exceeded = used > limit;
      const completed = isDoneStatus(node.effectiveStatus);

      if (rt) {
        const attemptStr = rt.attempt ? ' · attempt ' + rt.attempt + '/' + (rt.max_attempts || '-') : '';
        phaseEl.textContent = rt.phase + attemptStr;
      } else {
        phaseEl.textContent = completed ? 'completed' : 'idle';
      }

      const badges = [];
      if (used > 0) {
        badges.push('<span class="mini-pill' + (exceeded ? ' warn' : ' afk') + '">' + formatTokensK(used) + ' / ' + formatTokensK(limit) + '</span>');
      }
      if (wt && wt.branch) {
        badges.push('<span class="mini-pill">' + escapeHtml(truncateText(wt.branch, 20)) + '</span>');
      }
      badgesEl.innerHTML = badges.join('');

      const activePhase = rt ? rt.phase : (completed ? 'done' : '');
      const activeIdx = PHASES.indexOf(activePhase);
      const isFailed = activePhase === 'failed' || node.effectiveStatus === 'failed';

      const stepperHtml = '<div class="phase-stepper">' + PHASES.map((step, idx) => {
        let cls = 'phase-step';
        if (isFailed && idx === Math.max(0, activeIdx)) {
          cls += ' failed';
        } else if (activePhase === 'done' || (activeIdx >= 0 && idx < activeIdx)) {
          cls += ' done';
        } else if (idx === activeIdx) {
          cls += ' active';
        }
        return (idx > 0 ? '<span class="phase-arrow">&rarr;</span>' : '') + '<span class="' + cls + '">' + step + '</span>';
      }).join('') + '</div>';

      const szHtml = used > 0
        ? '<div class="sz-wrap"><div class="sz-track"><div class="sz-fill' + (exceeded ? ' exceeded' : '') + '" style="width:' + pct + '%"></div></div></div>'
        : '';

      const logEntries = [];
      const fallbackTs = formatClock((rt && rt.updated_at) || state.generatedAt);
      if (wt) {
        logEntries.push({ ts: fallbackTs, dot: 'accent', msg: 'worktree attached: ' + wt.path + (wt.head ? ' @ ' + wt.head : '') });
      }
      if (rt && rt.last_message) {
        logEntries.push({ ts: fallbackTs, dot: isFailed ? 'rose' : 'mint', msg: rt.last_message });
      }
      if (rt && rt.log_tail) {
        const lines = rt.log_tail.split(/\\r?\\n/).map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          const tsMatch = line.match(/^\\[?(\\d{2}:\\d{2}:\\d{2})\\]?\\s+(.*)$/);
          const ts = tsMatch ? tsMatch[1] : fallbackTs;
          const msg = tsMatch ? tsMatch[2] : line;
          const lower = msg.toLowerCase();
          const dot = lower.indexOf('error') !== -1 || lower.indexOf('fail') !== -1
            ? 'rose'
            : (lower.indexOf('pass') !== -1 || lower.indexOf('done') !== -1 || lower.indexOf('ok') !== -1 ? 'mint' : 'accent');
          logEntries.push({ ts, dot, msg });
        }
      }
      if (logEntries.length === 0) {
        logEntries.push({ ts: fallbackTs, dot: completed ? 'mint' : 'amber', msg: 'No active worker stream for ' + node.id + ' (' + node.effectiveStatus + ')' });
      }

      const streamHtml = '<div class="log-stream">' + logEntries.map((entry) =>
        '<div class="log-line">' +
        '<span class="log-dot ' + entry.dot + '"></span>' +
        '<span class="log-ts">[' + escapeHtml(entry.ts) + ']</span>' +
        '<span class="log-msg">' + escapeHtml(entry.msg) + '</span>' +
        '</div>'
      ).join('') + '</div>';

      bodyEl.innerHTML = stepperHtml + szHtml + streamHtml;
    }

    function renderSidebar(state) {
      const m = state.metrics;
      document.getElementById('projectTag').textContent = state.project.name;

      const compClass = m.complexityLabel === 'High' ? 'rose' : (m.complexityLabel === 'Medium' ? 'amber' : 'mint');
      const overviewCards = [
        {
          label: 'Complexity',
          val: m.complexityLabel + ' · ' + m.complexityScore,
          cls: compClass,
          icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V10"/><path d="M18 20V4"/><path d="M6 20v-4"/></svg>'
        },
        {
          label: 'Critical Path',
          val: m.criticalPathLength + (m.criticalPathLength === 1 ? ' step' : ' steps'),
          cls: 'accent',
          icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>'
        },
        {
          label: 'Max Parallel',
          val: m.maxParallelism + (m.maxParallelism === 1 ? ' wave' : ' waves'),
          cls: '',
          icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/></svg>'
        },
        {
          label: 'Worktrees',
          val: m.activeWorktreesCount + ' / ' + state.project.maxParallelWorktrees,
          cls: '',
          icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>'
        },
        {
          label: 'AFK / HITL',
          val: m.afkCount + ' / ' + m.hitlCount,
          cls: '',
          icon: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>'
        }
      ];

      let overviewHtml = overviewCards.map((c) =>
        '<div class="side-card">' +
        '<div class="card-left"><span class="card-icon">' + c.icon + '</span><span class="card-name">' + c.label + '</span></div>' +
        '<span class="card-val ' + c.cls + '">' + escapeHtml(c.val) + '</span>' +
        '</div>'
      ).join('');

      if (state.dag && state.dag.hasCycle) {
        overviewHtml +=
          '<div class="side-card alert">' +
          '<div class="card-left"><span class="card-icon" style="color:#e27878;border-color:rgba(226,120,120,0.4)">!</span><span class="card-name" style="color:#e27878">Cycle Detected</span></div>' +
          '<span class="card-val rose">Fix DAG</span>' +
          '</div>';
      }

      document.getElementById('overviewList').innerHTML = overviewHtml;

      const agents = Array.isArray(state.agents) ? state.agents : [];
      const totalActiveRuns = agents.reduce((sum, a) => {
        const count = Number(a.activeCount);
        return sum + (Number.isFinite(count) ? count : (a.status === 'active' ? 1 : 0));
      }, 0);
      document.getElementById('agentCountLabel').textContent = totalActiveRuns + ' active';
      const agentListEl = document.getElementById('agentList');
      if (agents.length === 0) {
        agentListEl.innerHTML = '<div class="muted-placeholder">No sub-agents configured.</div>';
      } else {
        agentListEl.innerHTML = agents.map((agent) => {
          const runs = Array.isArray(agent.activeRuns) ? agent.activeRuns : [];
          const activeCount = Number.isFinite(Number(agent.activeCount)) ? Number(agent.activeCount) : runs.length;
          const modelTag = formatModelTag(agent.model);

          if (activeCount > 1) {
            const runsHtml = runs.map((run) => {
              const runSelected = uiState.selectedId === run.ticketId;
              const limit = run.smartZoneLimit || state.project.smartZoneLimitTokens || 100000;
              const used = run.contextTokens || 0;
              const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
              const exceeded = used > limit;
              const attemptText = run.maxAttempts > 0
                ? '#' + run.attempt + '/' + run.maxAttempts
                : (run.attempt > 0 ? '#' + run.attempt : '#0');
              const rowTitle = run.ticketId + ' · attempt ' + attemptText + ' · Smart Zone ' + pct + '%';
              return '<button class="agent-run-row' + (runSelected ? ' selected' : '') + '" data-agent-ticket="' + escapeHtml(run.ticketId) + '" title="' + escapeHtml(rowTitle) + '">' +
                '<span class="agent-run-id">' + escapeHtml(truncateText(run.ticketId, 13)) + '</span>' +
                '<span class="agent-run-meta">' +
                '<span>' + escapeHtml(attemptText) + '</span>' +
                '<span class="agent-run-sz' + (exceeded ? ' exceeded' : '') + '">' + pct + '%</span>' +
                '</span>' +
                '</button>';
            }).join('');

            return '<div class="side-card agent-card-multi">' +
              '<div class="agent-card-head">' +
              '<div class="card-left">' +
              '<span class="agent-dot active"></span>' +
              '<span class="card-name">' + escapeHtml(agent.name) + '</span>' +
              '<span class="agent-model">' + escapeHtml(modelTag) + '</span>' +
              '</div>' +
              '<span class="agent-count-pill">' + activeCount + ' active</span>' +
              '</div>' +
              '<div class="agent-runs' + (runs.length > 4 ? ' scrollable' : '') + '">' + runsHtml + '</div>' +
              '</div>';
          }

          const singleTicketId = activeCount === 1 ? (runs[0]?.ticketId || agent.activeTicketId || null) : null;
          const isActive = activeCount === 1 && Boolean(singleTicketId);
          const isSelected = isActive && uiState.selectedId === singleTicketId;
          const statusText = isActive ? truncateText(singleTicketId, 13) : 'idle';
          const inner =
            '<div class="card-left">' +
            '<span class="agent-dot' + (isActive ? ' active' : '') + '"></span>' +
            '<span class="card-name">' + escapeHtml(agent.name) + '</span>' +
            '<span class="agent-model">' + escapeHtml(modelTag) + '</span>' +
            '</div>' +
            '<span class="agent-status' + (isActive ? ' active' : '') + '" title="' + escapeHtml(isActive ? singleTicketId : 'idle') + '">' + escapeHtml(statusText) + '</span>';

          if (isActive) {
            return '<button class="side-card clickable' + (isSelected ? ' selected' : '') + '" data-agent-ticket="' + escapeHtml(singleTicketId) + '">' + inner + '</button>';
          }
          return '<div class="side-card">' + inner + '</div>';
        }).join('');

        agentListEl.querySelectorAll('[data-agent-ticket]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const tid = btn.getAttribute('data-agent-ticket');
            if (!tid) return;
            uiState.selectedId = tid;
            renderAll();
            centerOnNode(tid);
          });
        });
      }

      const scopedNodes = getScopedNodes(state);
      const filtered = scopedNodes.filter(nodeMatchesFilter);
      document.getElementById('ticketCountLabel').textContent = filtered.length + ' / ' + scopedNodes.length;

      const listEl = document.getElementById('ticketList');
      if (filtered.length === 0) {
        listEl.innerHTML = '<div class="muted-placeholder">No matching tickets.</div>';
        return;
      }

      listEl.innerHTML = filtered.map((node) => {
        const selected = uiState.selectedId === node.id;
        const color = statusColor(node.effectiveStatus);
        const tag = node.runtime ? node.runtime.phase : node.effectiveStatus;
        return '<button class="side-card clickable' + (selected ? ' selected' : '') + '" data-select-ticket="' + escapeHtml(node.id) + '">' +
          '<div class="card-left">' +
          '<span class="st-dot" style="background:' + color + '"></span>' +
          '<div class="card-text">' +
          '<span class="card-name">' + escapeHtml(truncateText(node.title, 24)) + '</span>' +
          '<span class="card-sub">' + escapeHtml(node.id) + '</span>' +
          '</div></div>' +
          '<span class="st-tag">' + escapeHtml(truncateText(tag, 12)) + '</span>' +
          '</button>';
      }).join('');

      listEl.querySelectorAll('[data-select-ticket]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tid = btn.getAttribute('data-select-ticket');
          uiState.selectedId = tid;
          renderAll();
          centerOnNode(tid);
        });
      });
    }

    function renderAll() {
      if (!uiState.data) return;
      ensureSelection(uiState.data);
      renderControls(uiState.data);
      renderFilterDock(uiState.data);
      renderDag(uiState.data);
      renderSpecPanel(uiState.data);
      renderRightPanel(uiState.data);
      renderSidebar(uiState.data);
    }

    async function fetchState() {
      try {
        const query = '?source=' + encodeURIComponent(uiState.selectedSource || 'current');
        const res = await fetch('/api/state' + query, { cache: 'no-store' });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        uiState.data = await res.json();
        uiState.offline = false;
        renderAll();
      } catch {
        uiState.offline = true;
        if (uiState.data) {
          renderControls(uiState.data);
        } else {
          document.getElementById('livePill').className = 'live-pill offline';
          document.getElementById('liveLabel').textContent = 'Offline';
        }
      }
    }

    function startPolling() {
      if (uiState.timerId) clearInterval(uiState.timerId);
      uiState.timerId = setInterval(() => {
        if (!uiState.paused) {
          fetchState();
        }
      }, 2000);
    }

    function togglePause() {
      uiState.paused = !uiState.paused;
      if (uiState.data) renderControls(uiState.data);
      if (!uiState.paused) fetchState();
    }

    (function initSplitters() {
      const studioRoot = document.getElementById('studioRoot');
      const mainCol = document.getElementById('mainCol');
      const canvasShell = document.getElementById('canvasShell');
      const consoleDock = document.getElementById('consoleDock');
      const specPanel = document.getElementById('specPanel');
      const sidebarPanel = document.getElementById('sidebarPanel');
      const splitterH = document.getElementById('splitterH');
      const splitterConsole = document.getElementById('splitterConsole');
      const splitterSidebar = document.getElementById('splitterSidebar');

      let layout = { canvasRatio: 0.62, specRatio: 0.5, sidebarWidth: 288 };
      try {
        const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) || 'null');
        if (saved && typeof saved === 'object') {
          if (typeof saved.canvasRatio === 'number' && Number.isFinite(saved.canvasRatio)) {
            layout.canvasRatio = saved.canvasRatio;
          }
          if (typeof saved.specRatio === 'number' && Number.isFinite(saved.specRatio)) {
            layout.specRatio = saved.specRatio;
          }
          if (typeof saved.sidebarWidth === 'number' && Number.isFinite(saved.sidebarWidth)) {
            layout.sidebarWidth = saved.sidebarWidth;
          }
        }
      } catch {
      }

      function saveLayout() {
        try {
          localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
        } catch {
        }
      }

      function applyLayout() {
        const clampedSidebar = Math.min(480, Math.max(230, Math.round(layout.sidebarWidth)));
        layout.sidebarWidth = clampedSidebar;
        sidebarPanel.style.flex = '0 0 ' + clampedSidebar + 'px';
        sidebarPanel.style.width = clampedSidebar + 'px';

        const clampedCanvas = Math.min(0.82, Math.max(0.28, layout.canvasRatio));
        layout.canvasRatio = clampedCanvas;
        canvasShell.style.flex = '0 0 ' + (clampedCanvas * 100).toFixed(2) + '%';

        const clampedSpec = Math.min(0.75, Math.max(0.25, layout.specRatio));
        layout.specRatio = clampedSpec;
        specPanel.style.flex = '0 0 ' + (clampedSpec * 100).toFixed(2) + '%';
      }

      applyLayout();

      splitterH.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        splitterH.classList.add('dragging');
        document.body.classList.add('resizing-h');
        splitterH.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const rect = mainCol.getBoundingClientRect();
          const avail = Math.max(1, rect.height - 12);
          const rawPx = ev.clientY - rect.top - 6;
          const clampedPx = Math.min(avail - 180, Math.max(220, rawPx));
          layout.canvasRatio = clampedPx / avail;
          canvasShell.style.flex = '0 0 ' + (layout.canvasRatio * 100).toFixed(2) + '%';
        };
        const onUp = () => {
          splitterH.classList.remove('dragging');
          document.body.classList.remove('resizing-h');
          splitterH.removeEventListener('pointermove', onMove);
          splitterH.removeEventListener('pointerup', onUp);
          splitterH.removeEventListener('pointercancel', onUp);
          saveLayout();
        };
        splitterH.addEventListener('pointermove', onMove);
        splitterH.addEventListener('pointerup', onUp);
        splitterH.addEventListener('pointercancel', onUp);
      });

      splitterConsole.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        splitterConsole.classList.add('dragging');
        document.body.classList.add('resizing-v');
        splitterConsole.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const rect = consoleDock.getBoundingClientRect();
          const avail = Math.max(1, rect.width - 12);
          const rawPx = ev.clientX - rect.left - 6;
          const clampedPx = Math.min(avail - 260, Math.max(260, rawPx));
          layout.specRatio = clampedPx / avail;
          specPanel.style.flex = '0 0 ' + (layout.specRatio * 100).toFixed(2) + '%';
        };
        const onUp = () => {
          splitterConsole.classList.remove('dragging');
          document.body.classList.remove('resizing-v');
          splitterConsole.removeEventListener('pointermove', onMove);
          splitterConsole.removeEventListener('pointerup', onUp);
          splitterConsole.removeEventListener('pointercancel', onUp);
          saveLayout();
        };
        splitterConsole.addEventListener('pointermove', onMove);
        splitterConsole.addEventListener('pointerup', onUp);
        splitterConsole.addEventListener('pointercancel', onUp);
      });

      splitterSidebar.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        splitterSidebar.classList.add('dragging');
        document.body.classList.add('resizing-v');
        splitterSidebar.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const rect = studioRoot.getBoundingClientRect();
          const rawWidth = rect.right - 12 - ev.clientX - 6;
          const clampedWidth = Math.min(480, Math.max(230, Math.round(rawWidth)));
          layout.sidebarWidth = clampedWidth;
          sidebarPanel.style.flex = '0 0 ' + clampedWidth + 'px';
          sidebarPanel.style.width = clampedWidth + 'px';
        };
        const onUp = () => {
          splitterSidebar.classList.remove('dragging');
          document.body.classList.remove('resizing-v');
          splitterSidebar.removeEventListener('pointermove', onMove);
          splitterSidebar.removeEventListener('pointerup', onUp);
          splitterSidebar.removeEventListener('pointercancel', onUp);
          saveLayout();
        };
        splitterSidebar.addEventListener('pointermove', onMove);
        splitterSidebar.addEventListener('pointerup', onUp);
        splitterSidebar.addEventListener('pointercancel', onUp);
      });
    })();

    (function bindPanZoom() {
      const viewport = document.getElementById('canvasViewport');
      let dragging = false;
      let startX = 0;
      let startY = 0;
      let originPanX = 0;
      let originPanY = 0;

      viewport.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.node-group')) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        originPanX = uiState.panX;
        originPanY = uiState.panY;
        viewport.classList.add('dragging');
        viewport.setPointerCapture(e.pointerId);
      });

      viewport.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        uiState.panX = originPanX + (e.clientX - startX);
        uiState.panY = originPanY + (e.clientY - startY);
        applyViewportTransform();
      });

      const endDrag = () => {
        dragging = false;
        viewport.classList.remove('dragging');
      };
      viewport.addEventListener('pointerup', endDrag);
      viewport.addEventListener('pointercancel', endDrag);

      viewport.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = viewport.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const nextZoom = Math.min(2.2, Math.max(0.35, uiState.zoom * factor));
        const ratio = nextZoom / uiState.zoom;
        uiState.panX = mx - (mx - uiState.panX) * ratio;
        uiState.panY = my - (my - uiState.panY) * ratio;
        uiState.zoom = nextZoom;
        applyViewportTransform();
      }, { passive: false });
    })();

    document.getElementById('sourceSelect').addEventListener('change', (e) => {
      uiState.selectedSource = e.currentTarget.value || 'current';
      uiState.selectedSpec = 'all';
      uiState.focusChain = false;
      uiState.hasFitted = false;
      fetchState();
    });

    document.getElementById('specSelect').addEventListener('change', (e) => {
      uiState.selectedSpec = e.currentTarget.value || 'all';
      uiState.hasFitted = false;
      renderAll();
    });

    document.getElementById('btnCritical').addEventListener('click', () => {
      uiState.highlightCritical = !uiState.highlightCritical;
      renderAll();
    });

    document.getElementById('btnFocusChain').addEventListener('click', () => {
      uiState.focusChain = !uiState.focusChain;
      uiState.hasFitted = false;
      renderAll();
    });

    document.getElementById('btnZoomIn').addEventListener('click', () => {
      uiState.zoom = Math.min(2.2, uiState.zoom * 1.18);
      applyViewportTransform();
    });

    document.getElementById('btnZoomOut').addEventListener('click', () => {
      uiState.zoom = Math.max(0.35, uiState.zoom / 1.18);
      applyViewportTransform();
    });

    document.getElementById('btnFit').addEventListener('click', () => {
      fitView();
    });

    document.getElementById('btnReset').addEventListener('click', () => {
      uiState.highlightCritical = false;
      uiState.focusChain = false;
      uiState.selectedSpec = 'all';
      uiState.statusFilter = 'all';
      uiState.searchQuery = '';
      uiState.hasFitted = false;
      document.getElementById('searchInput').value = '';
      renderAll();
    });

    document.getElementById('btnBrand').addEventListener('click', () => {
      fitView();
    });

    document.querySelectorAll('[data-right-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-right-tab') || 'telemetry';
        if (uiState.rightTab !== nextTab) {
          uiState.rightTab = nextTab;
          if (uiState.data) renderRightPanel(uiState.data);
        }
      });
    });

    document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
    document.getElementById('lightboxModal').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeLightbox();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeLightbox();
    });

    document.getElementById('btnRefresh').addEventListener('click', () => {
      fetchState();
    });

    document.getElementById('btnPause').addEventListener('click', togglePause);
    document.getElementById('livePill').addEventListener('click', togglePause);

    document.getElementById('searchInput').addEventListener('input', (e) => {
      uiState.searchQuery = e.currentTarget.value.trim();
      renderAll();
    });

    fetchState();
    startPolling();
  </script>
</body>
</html>`;
}

function serveEvidenceImage(repoRoot, pathname, req, res) {
  const rest = pathname.slice('/api/evidence/'.length);
  const parts = rest.split('/');
  if (parts.length !== 2) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  let ticketId = '';
  let filename = '';
  try {
    ticketId = decodeURIComponent(parts[0]);
    filename = decodeURIComponent(parts[1]);
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  if (!isSafePathSegment(ticketId) || !isSafePathSegment(filename)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  const ext = path.extname(filename).toLowerCase();
  const contentType = IMAGE_MIME_TYPES[ext];
  if (!contentType) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  const evidenceBase = path.resolve(repoRoot, '.agents', 'evidence');
  const targetPath = path.resolve(evidenceBase, ticketId, filename);
  if (!targetPath.startsWith(`${evidenceBase}${path.sep}`)) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not Found' }));
      return;
    }
    const bytes = fs.readFileSync(targetPath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  } catch {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  }
}

function startServer(repoRoot, host, port) {
  const html = renderDashboardHtml();
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    const url = new URL(req.url || '/', `http://${host}:${port}`);
    if (url.pathname === '/api/state') {
      const sourceParam = url.searchParams.get('source') || 'current';
      const state = buildDashboardState(repoRoot, sourceParam);
      const body = JSON.stringify(state);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    if (url.pathname.startsWith('/api/evidence/')) {
      serveEvidenceImage(repoRoot, url.pathname, req, res);
      return;
    }

    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.listen(port, host, () => {
    const addr = server.address();
    const activePort = typeof addr === 'object' && addr ? addr.port : port;
    process.stdout.write(`Agents Workflow Dashboard listening at http://${host}:${activePort} (root: ${repoRoot})\n`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const cli = parseCliArgs(process.argv.slice(2));
const repoRoot = resolveRepoRoot(cli.root);

if (cli.once) {
  const state = buildDashboardState(repoRoot);
  fs.writeSync(1, `${JSON.stringify(state, null, 2)}\n`);
} else {
  startServer(repoRoot, cli.host, cli.port);
}
