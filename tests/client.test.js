const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  resolveAuthentication,
  evidenceSessionConfig,
  runtimeEnvironment,
  runtimeOptions,
} = require("../dist/copilot-client");
const clientModule = require("../dist/copilot-client");
const { withCopilotAnalysisClient } = require("../dist/copilot-analyzer");
const { withCleanup, resolveWithin } = require("../dist/shared");

test("token precedence and local/CI defaults are explicit", () => {
  const env = {
    CI: "true",
    COPILOT_GITHUB_TOKEN: "copilot",
    GH_TOKEN: "gh",
    GITHUB_TOKEN: "actions",
  };
  assert.deepEqual(resolveAuthentication({ token: "explicit" }, env), {
    gitHubToken: "explicit",
    useLoggedInUser: false,
  });
  assert.equal(resolveAuthentication({}, env).gitHubToken, "copilot");
  assert.equal(
    resolveAuthentication({}, { CI: "true", GITHUB_TOKEN: "actions" })
      .gitHubToken,
    "actions",
  );
  assert.equal(resolveAuthentication({}, {}).useLoggedInUser, true);
  assert.equal(
    resolveAuthentication({ allowStoredLogin: true }, { CI: "true" })
      .useLoggedInUser,
    true,
  );
  assert.throws(
    () => resolveAuthentication({ allowStoredLogin: false }, {}),
    /non-interactive/,
  );
  assert.throws(
    () => resolveAuthentication({}, { CI: "true" }),
    /non-interactive/,
  );
  assert.throws(() => resolveAuthentication({ token: " " }, {}), /empty/);
});

test("runtime preserves Windows CLI discovery without forwarding secrets or overrides", () => {
  for (const extensionKey of ["PATHEXT", "PathExt"]) {
    const preserved = {
      Path: "C:\\Windows\\System32;C:\\Program Files\\GitHub CLI",
      [extensionKey]: ".COM;.EXE;.BAT;.CMD",
      SystemRoot: "C:\\Windows",
      USERPROFILE: "C:\\Users\\test",
      APPDATA: "C:\\Users\\test\\AppData\\Roaming",
      GH_CONFIG_DIR: "C:\\gh-config",
      HTTPS_PROXY: "http://proxy.example:8080",
    };
    assert.deepEqual(
      runtimeEnvironment({
        ...preserved,
        COPILOT_GITHUB_TOKEN: "synthetic-copilot-token",
        GH_TOKEN: "synthetic-gh-token",
        GITHUB_TOKEN: "synthetic-actions-token",
        ENCRYPTION_KEY: "synthetic-app-secret",
        NODE_OPTIONS: "--require injected.js",
        COPILOT_PROVIDER_BASE_URL: "https://provider.example",
        COPILOT_PROVIDER_API_KEY: "synthetic-provider-key",
        COPILOT_DISABLE_KEYTAR: "1",
        COPILOT_CLI_PATH: "/untrusted/runtime",
      }),
      preserved,
    );
  }
});

test("stored login retains OS credential access with separate session storage", () => {
  const root = path.join(os.tmpdir(), "synthetic-analysis");
  const home = path.join(os.tmpdir(), "synthetic-login");
  for (const env of [{}, { COPILOT_HOME: home }]) {
    const config = runtimeOptions(resolveAuthentication({}, env), root, env);
    assert.equal(config.mode, "copilot-cli");
    assert.equal(config.useLoggedInUser, true);
    assert.equal(config.gitHubToken, undefined);
    assert.equal(
      config.baseDirectory,
      env.COPILOT_HOME || path.join(os.homedir(), ".copilot"),
    );
    assert.equal(config.workingDirectory, root);
    assert.equal(config.env.COPILOT_DISABLE_KEYTAR, undefined);
  }
});

test("every token source keeps empty mode and never uses local login storage", () => {
  const root = path.join(os.tmpdir(), "synthetic-analysis");
  for (const ci of [undefined, "true"]) {
    for (const source of [
      "explicit",
      "COPILOT_GITHUB_TOKEN",
      "GH_TOKEN",
      "GITHUB_TOKEN",
    ]) {
      const env = {
        CI: ci,
        COPILOT_HOME: path.join(os.tmpdir(), "synthetic-login"),
        ...(source === "explicit" ? {} : { [source]: "synthetic-token" }),
      };
      const auth = resolveAuthentication(
        source === "explicit" ? { token: "synthetic-token" } : {},
        env,
      );
      const config = runtimeOptions(auth, root, env);
      assert.equal(config.mode, "empty");
      assert.equal(config.useLoggedInUser, false);
      assert.equal(config.gitHubToken, "synthetic-token");
      assert.equal(config.baseDirectory, root);
      assert.equal(config.workingDirectory, root);
      assert.deepEqual(config.env, {});
    }
  }
});

test("both stages use tool-free isolated session configuration", () => {
  for (const model of ["small", "big"]) {
    const config = evidenceSessionConfig(model);
    assert.deepEqual(config.availableTools, []);
    assert.deepEqual(config.tools, []);
    assert.equal(config.enableConfigDiscovery, false);
    assert.equal(config.enableFileHooks, false);
    assert.equal(config.enableSkills, false);
    assert.equal(config.enableSessionStore, false);
    assert.equal(config.enableSessionTelemetry, false);
    assert.equal(config.enableExperimentalMode, false);
    assert.equal(config.enableHostGitOperations, false);
    assert.equal(config.enableOnDemandInstructionDiscovery, false);
    assert.equal(config.customAgentsLocalOnly, true);
    assert.equal(config.coauthorEnabled, false);
    assert.equal(config.manageScheduleEnabled, false);
    assert.equal(config.skipEmbeddingRetrieval, true);
    assert.equal(config.embeddingCacheStorage, "in-memory");
    assert.equal(config.mcpOAuthTokenStorage, "in-memory");
    assert.deepEqual(config.includedBuiltinSkills, []);
    assert.deepEqual(config.pluginDirectories, []);
    assert.deepEqual(config.mcpServers, {});
    assert.deepEqual(config.memory, { enabled: false });
    assert.deepEqual(config.infiniteSessions, { enabled: false });
    assert.equal(config.systemMessage.mode, "replace");
    assert.equal(config.skipCustomInstructions, true);
    assert.match(config.onPermissionRequest().kind, /denied/);
  }
});

test("preflight rejects unavailable models without invoking analysis", async (t) => {
  t.mock.method(clientModule, "usingClient", (_auth, callback) =>
    callback(
      {},
      {
        async getAuthStatus() {
          return { isAuthenticated: true };
        },
        async listModels() {
          return [{ id: "small" }];
        },
      },
    ),
  );
  await assert.rejects(
    withCopilotAnalysisClient(
      { smallModel: "small", bigModel: "unavailable" },
      undefined,
      () => assert.fail("Must not run"),
    ),
    (error) => error.code === "COPILOT_MODEL_UNAVAILABLE",
  );
});

test("cleanup errors do not erase the primary error", async () => {
  await assert.rejects(
    withCleanup(
      async () => {
        throw new Error("primary");
      },
      async () => {
        throw new Error("cleanup");
      },
    ),
    /primary; cleanup failed: cleanup/,
  );
});

test("path validation rejects parent junctions and traversal", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pwfa-path-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outside = path.join(root, "outside");
  const inside = path.join(root, "inside");
  fs.mkdirSync(outside);
  fs.mkdirSync(inside);
  fs.symlinkSync(
    outside,
    path.join(inside, "link"),
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.throws(
    () => resolveWithin(inside, "link/new.json", "Output"),
    /symbolic/,
  );
  assert.throws(
    () => resolveWithin(inside, "../outside/data", "Output"),
    /outside/,
  );
});
