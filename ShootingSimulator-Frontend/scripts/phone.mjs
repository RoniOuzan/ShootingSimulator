// The phone version: the same page with the solver inside it, so it needs no computer.
//   npm run build:phone   into dist-phone/, ready to put on a website
//   npm run dev:phone     to try it here
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND = join(FRONTEND, "..", "ShootingSimulator-Backend");
const VITE = `"${process.execPath}" "${join(FRONTEND, "node_modules", "vite", "bin", "vite.js")}"`;

function run(commandLine, cwd) {
  const { status } = spawnSync(commandLine, { cwd, stdio: "inherit", shell: true });
  if (status !== 0) process.exit(status ?? 1);
}

const maven = process.platform === "win32" ? `"${join(BACKEND, "mvnw.cmd")}"` : `sh "${join(BACKEND, "mvnw")}"`;
run(`${maven} -q process-classes -Pweb`, BACKEND);
run(process.argv.includes("--dev") ? `${VITE} --mode phone --port 5174 --strictPort --open` : `${VITE} build --mode phone`, FRONTEND);
