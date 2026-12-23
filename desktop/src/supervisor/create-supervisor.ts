import { posix, win32 } from "path";

import { AppConfig, PlainSecrets, SECRET_NAMES } from "../app-config";
import { AppPaths } from "../app-paths";
import {
  backendOrigin,
  composeBackendEnv,
  composeFrontendEnv,
  frontendOrigin,
} from "../env";
import { FetchLike } from "../health";
import { Logger } from "../logger";
import { BACKEND_HEALTH_PATH } from "./backend";
import { backendDepsPath } from "./backend-deps";
import { packedAppPath } from "./packed-app";
import { createBootSupervisor, LayerTarget } from "./boot";
import { ChildOptions, createChildLauncher, SpawnFn } from "./child";
import { Clock } from "./clock";
import { FRONTEND_HEALTH_PATH } from "./frontend";
import { parentWatchPath } from "./parent-watch";
import { BootOptions, PostgresRunner, Supervisor } from "./types";

/**
 * The one call the Electron main process makes to get a supervisor: it turns
 * the bootstrap's result (`loadOrCreateConfig`) and the resolved paths into
 * the two child environments, the two working directories, the two health
 * URLs and the path of the parent-watch preload, and wires them to the state
 * machine.
 */

export interface SupervisorInput {
  /** `resolveAppPaths(...)`. */
  readonly paths: AppPaths;
  /** `loadOrCreateConfig(...).config`; only the ports are read. */
  readonly config: Pick<AppConfig, "ports">;
  /** `loadOrCreateConfig(...).secrets`. */
  readonly secrets: PlainSecrets;
  readonly logger: Logger;
  readonly postgres: PostgresRunner;
  /** `process.env`; only the allowlisted names in `env.ts` reach a child. */
  readonly baseEnv: Readonly<Record<string, string | undefined>>;
  /** `process.execPath`: Electron's binary, run as Node. */
  readonly execPath: string;
  /** Decides the path flavour of the layer directories. Default: the host's. */
  readonly platform?: NodeJS.Platform;
  readonly spawn?: SpawnFn;
  /** Whether a file exists; `fs.existsSync` unless a spec replaces it. */
  readonly fileExists?: (path: string) => boolean;
  readonly fetch?: FetchLike;
  readonly clock?: Clock;
  readonly options?: Partial<BootOptions>;
  readonly childOptions?: Partial<ChildOptions>;
}

export interface LayerTargets {
  readonly backend: LayerTarget;
  readonly frontend: LayerTarget;
}

/**
 * Where each layer runs and how to tell it is up. Throws `ChildEnvError` when
 * a secret is empty or too short: that is a damaged install, found before
 * anything has been started.
 */
export function layerTargets(
  input: Pick<
    SupervisorInput,
    "paths" | "config" | "secrets" | "baseEnv" | "platform"
  >,
): LayerTargets {
  const { ports } = input.config;
  const path = (input.platform ?? process.platform) === "win32" ? win32 : posix;
  const packedApp = packedAppPath(input.paths.resourcesDir, input.platform);
  return {
    backend: {
      cwd: path.join(input.paths.resourcesDir, "backend"),
      preloads: [
        backendDepsPath(input.paths.resourcesDir, input.platform),
        packedApp,
      ],
      env: composeBackendEnv(
        { ports, secrets: input.secrets },
        input.paths.data,
        input.baseEnv,
      ),
      healthUrl: `${backendOrigin(ports)}${BACKEND_HEALTH_PATH}`,
    },
    frontend: {
      cwd: path.join(input.paths.resourcesDir, "frontend"),
      preloads: [packedApp],
      env: composeFrontendEnv({ ports }, input.baseEnv),
      healthUrl: `${frontendOrigin(ports)}${FRONTEND_HEALTH_PATH}`,
    },
  };
}

export function createSupervisor(input: SupervisorInput): Supervisor {
  const { logger } = input;
  // Before any child can print one: a secret in a child's output is replaced
  // in the log file, the failure's log tail and stdout alike.
  for (const name of SECRET_NAMES) logger.redact(input.secrets[name]);
  const targets = layerTargets(input);
  return createBootSupervisor({
    postgres: input.postgres,
    launch: createChildLauncher({
      execPath: input.execPath,
      parentWatch: parentWatchPath(input.paths.resourcesDir, input.platform),
      logger,
      spawn: input.spawn,
      fileExists: input.fileExists,
      clock: input.clock,
      options: input.childOptions,
    }),
    logger,
    backend: targets.backend,
    frontend: targets.frontend,
    fetch: input.fetch,
    clock: input.clock,
    options: input.options,
  });
}
