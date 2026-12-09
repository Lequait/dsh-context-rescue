/**
 * resolveWindow reads the route from the request header.
 *
 * The host logs an EpochHeader `{ config, adapterDefaults?, tools? }`, and the
 * provider/model live under `config` (dsh-session canonicalHeader). Reading the
 * top level leaves both undefined: the model registry never gets a model id and
 * the window falls back to `windowFallback` (196608 by default), even when the
 * session already declared its real window through `requestContext()`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { resolveWindow } from '../lib/measure.js';

const FALLBACK = 196608;

/** The host surface resolveWindow reads: the llm service and one session. */
function host({ header, requestContext, contextWindow, resolveModelInfo } = {}) {
  const calls = [];
  const ctx = {
    llm: {
      async resolveModelInfo(provider, model, signal) {
        calls.push({ provider: provider ?? null, model: model ?? null, signal: signal ?? null });
        return resolveModelInfo(provider, model);
      },
    },
  };
  const session = {};
  if (header !== undefined) session.requestHeader = () => header;
  if (requestContext !== undefined) session.requestContext = () => requestContext;
  if (contextWindow !== undefined) session.contextWindow = contextWindow;
  return { ctx, session, calls };
}

/** The exact-model contract the host enforces: the adapter's id must equal the asked model. */
function exactModel(contextWindow) {
  return (provider, model) => {
    if (typeof model !== 'string') throw new Error('INVALID_MODEL_INFO');
    return { provider, id: model, name: model, context: { contextWindow } };
  };
}

test('the route under EpochHeader.config resolves (regression: model was undefined)', async () => {
  const { ctx, session, calls } = host({
    header: { config: { provider: 'example-provider', model: 'example-model' }, tools: [] },
    resolveModelInfo: exactModel(1048576),
  });
  const window = await resolveWindow(ctx, { provider: 'example-provider', session, config: { windowFallback: FALLBACK } });
  assert.deepEqual(calls.map(call => ({ provider: call.provider, model: call.model })), [{ provider: 'example-provider', model: 'example-model' }]);
  assert.equal(window.windowTokens, 1048576);
  assert.equal(window.source, 'model-info');
  assert.equal(window.model, 'example-model');
});

test('the config route resolves without an explicit provider', async () => {
  const { ctx, session, calls } = host({
    header: { config: { provider: 'example-provider', model: 'example-model' }, tools: [] },
    resolveModelInfo: exactModel(1048576),
  });
  const window = await resolveWindow(ctx, { session, config: { windowFallback: FALLBACK } });
  assert.deepEqual(calls.map(call => ({ provider: call.provider, model: call.model })), [{ provider: 'example-provider', model: 'example-model' }]);
  assert.equal(window.windowTokens, 1048576);
  assert.equal(window.provider, 'example-provider');
  assert.equal(window.source, 'model-info');
});

test('a top-level route keeps resolving (older header shape)', async () => {
  const { ctx, session } = host({
    header: { provider: 'example-provider', model: 'example-model' },
    resolveModelInfo: exactModel(524288),
  });
  const window = await resolveWindow(ctx, { session, config: { windowFallback: FALLBACK } });
  assert.equal(window.windowTokens, 524288);
  assert.equal(window.source, 'model-info');
});

test('when model info fails the declared requestContext window is used', async () => {
  const { ctx, session } = host({
    header: { config: { provider: 'example-provider', model: 'example-model' } },
    requestContext: { provider: 'example-provider', model: 'example-model', contextWindow: 1048576 },
    resolveModelInfo: () => { throw new Error('INVALID_MODEL_INFO'); },
  });
  const window = await resolveWindow(ctx, { provider: 'example-provider', session, config: { windowFallback: FALLBACK } });
  assert.equal(window.windowTokens, 1048576);
  assert.equal(window.source, 'session-context');
});

test('session.contextWindow still wins over requestContext', async () => {
  const { ctx, session } = host({
    requestContext: { contextWindow: 1048576 },
    contextWindow: 524288,
  });
  const window = await resolveWindow(ctx, { session, config: { windowFallback: FALLBACK } });
  assert.equal(window.windowTokens, 524288);
  assert.equal(window.source, 'session');
});

test('with no model info and no session window the configured fallback stays', async () => {
  const { ctx, session } = host({
    header: { config: { provider: 'example-provider', model: 'example-model' } },
    resolveModelInfo: () => { throw new Error('INVALID_MODEL_INFO'); },
  });
  const window = await resolveWindow(ctx, { session, config: { windowFallback: FALLBACK } });
  assert.equal(window.windowTokens, FALLBACK);
  assert.equal(window.source, 'config');
  assert.equal(window.declared, null);
});
