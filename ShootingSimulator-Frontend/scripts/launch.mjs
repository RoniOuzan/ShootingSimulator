// Starts the app (Start-App.bat): builds whatever changed since last time, then runs the one Java program that is the
// solver, the page's server and the window (backend app/App.java). It stops by itself when the window is closed.
//   node scripts/launch.mjs         the app
//   node scripts/launch.mjs --dev   for editing the code (npm run dev): Vite, and a solver that restarts on Java changes
//   --no-window                     either of them, without opening the browser
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND = join(FRONTEND, "..", "ShootingSimulator-Backend");
const JAR = join(BACKEND, "target", "shooting-simulator.jar");
const BUILT_FROM = join(BACKEND, "target", "built-from.json");
const INSTALLED_FROM = join(FRONTEND, "node_modules", ".installed-from");
const VITE = join(FRONTEND, "node_modules", "vite", "bin", "vite.js");
const SOLVER_CLASS = "com.shooting_simulator.SimulatorServer";
const JAVA_VERSION = 17; // maven.compiler.release in pom.xml
const PAGE_PORT = 5173;
const SOLVER_PORT = 8080;
const WINDOWS = process.platform === "win32";

function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

/** Runs a command line and waits for it. It is one string because npm and mvnw are .cmd files, which need a shell. */
function run(what, commandLine, cwd, env = process.env) {
  console.log(what);
  if (spawnSync(commandLine, { cwd, env, stdio: "inherit", shell: true }).status !== 0) {
    fail(`"${what}" failed, see above.`);
  }
}

/** A JDK new enough to build and run the solver: JAVA_HOME, else the one on PATH, else the one WPILib installed. */
function findJdk() {
  const wpilib = "C:\\Users\\Public\\wpilib";
  const homes = [
    process.env.JAVA_HOME,
    null, // PATH
    ...(existsSync(wpilib) ? readdirSync(wpilib).sort().reverse().map((year) => join(wpilib, year, "jdk")) : []),
  ];
  for (const home of homes) {
    if (home === undefined || home === "") continue;
    const java = home === null ? "java" : join(home, "bin", "java");
    const settings = spawnSync(java, ["-XshowSettings:properties", "-version"], { encoding: "utf8" }).stderr ?? "";
    const realHome = settings.match(/java\.home = (.+)/)?.[1].trim();
    const version = Number(settings.match(/java\.specification\.version = (\d+)/)?.[1]);
    if (realHome && version >= JAVA_VERSION && existsSync(join(realHome, "bin", WINDOWS ? "javac.exe" : "javac"))) {
      return realHome;
    }
  }
  return fail(`This needs a Java JDK, version ${JAVA_VERSION} or newer. Install one (WPILib has it), then try again.`);
}

/** A fingerprint of files and folders by what is in them, so switching branches back and forth rebuilds nothing. */
function fingerprint(root, paths) {
  const hash = createHash("sha256");
  const add = (path) => {
    const full = join(root, path);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full).sort()) add(join(path, name));
    } else {
      hash.update(path).update("\0").update(readFileSync(full)).update("\0");
    }
  };
  paths.forEach(add);
  return hash.digest("hex");
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function installPackages() {
  const lock = fingerprint(FRONTEND, ["package.json", "package-lock.json"]);
  if (existsSync(VITE) && readText(INSTALLED_FROM) === lock) return;
  // --no-save: npm versions write package-lock.json differently, and GitHub's refuses what some others write
  run("Installing the page's packages...", "npm install --no-save --no-audit --no-fund", FRONTEND);
  writeFileSync(INSTALLED_FROM, lock);
}

function build(jdk) {
  const page = fingerprint(FRONTEND, ["src", "public", "index.html", "vite.config.ts", "package.json", "package-lock.json"]);
  const solver = fingerprint(BACKEND, ["src/main", "pom.xml"]);
  const built = JSON.parse(readText(BUILT_FROM) || "{}");
  if (existsSync(JAR) && built.page === page && built.solver === solver) return;

  // Until the build is done, the jar matches nothing: a build that is stopped halfway must run again
  rmSync(BUILT_FROM, { force: true });
  if (built.page !== page || !existsSync(join(FRONTEND, "dist", "index.html"))) {
    installPackages();
    run("Building the page...", `"${process.execPath}" "${VITE}" build --logLevel error`, FRONTEND);
  }
  // Maven only adds files, and the page's file names change with every build
  rmSync(join(BACKEND, "target", "classes", "page"), { recursive: true, force: true });
  run("Building the solver...", `"${join(BACKEND, "mvnw.cmd")}" -q package -Dmaven.test.skip=true`, BACKEND, { ...process.env, JAVA_HOME: jdk });
  writeFileSync(BUILT_FROM, JSON.stringify({ page, solver }));
}

/** Checks both addresses "localhost" can mean: Vite listens on one and the solver on the other. */
async function isInUse(port) {
  const listens = (host) => new Promise((resolve) => {
    const socket = connect({ port, host, timeout: 500 });
    const done = (result) => () => { socket.destroy(); resolve(result); };
    socket.on("connect", done(true)).on("error", done(false)).on("timeout", done(false));
  });
  return (await Promise.all([listens("127.0.0.1"), listens("::1")])).includes(true);
}

async function isAppRunning() {
  try {
    const reply = await fetch(`http://127.0.0.1:${PAGE_PORT}/app-name`, { signal: AbortSignal.timeout(2000) });
    return (await reply.text()) === "shooting-simulator";
  } catch {
    return false;
  }
}

/** Older versions left their solver running when closed. Stops that one, and never any other program. */
function stopLeftoverSolver() {
  if (!WINDOWS) return;
  spawnSync("powershell", ["-NoProfile", "-Command", `
    foreach ($id in (Get-NetTCPConnection -LocalPort ${SOLVER_PORT} -State Listen -ErrorAction SilentlyContinue).OwningProcess) {
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
      if ($p.Name -eq 'java.exe' -and $p.CommandLine -like '*${SOLVER_CLASS}*') {
        Write-Host 'Stopping a solver that an earlier run left behind...'
        Stop-Process -Id $id -Force
        Wait-Process -Id $id -Timeout 5 -ErrorAction SilentlyContinue
      }
    }`], { stdio: "inherit" });
}

async function freePorts() {
  if (await isInUse(PAGE_PORT)) {
    fail(`Port ${PAGE_PORT} is used by another program. If "npm run dev" is open, close it first.`);
  }
  if (await isInUse(SOLVER_PORT)) stopLeftoverSolver();
  if (await isInUse(SOLVER_PORT)) fail(`Port ${SOLVER_PORT}, which the solver needs, is used by another program. Close it first.`);
}

async function startApp() {
  const jdk = findJdk();
  // An app that is already running keeps the jar locked; the jar then only opens another window
  if (!(existsSync(JAR) && await isAppRunning())) {
    await freePorts();
    build(jdk);
  }
  const app = spawn(join(jdk, "bin", "java"), ["-jar", JAR, ...process.argv.slice(2)], { stdio: "inherit" });
  app.on("exit", (code) => process.exit(code ?? 1));
}

async function startDev() {
  if (await isAppRunning()) fail("The app is running. Close its window first.");
  await freePorts();
  const jdk = findJdk();
  installPackages();

  let solver = null;
  const stopTree = (child) => {
    if (!child || child.exitCode !== null) return;
    if (WINDOWS) spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"]);
    else child.kill();
  };
  const startSolver = () => {
    stopTree(solver);
    solver = spawn(`"${join(BACKEND, "mvnw.cmd")}" -q compile exec:java -Dexec.mainClass=${SOLVER_CLASS}`, {
      cwd: BACKEND, env: { ...process.env, JAVA_HOME: jdk }, stdio: ["ignore", "inherit", "inherit"], shell: true,
    });
  };

  const open = process.argv.includes("--no-window") ? [] : ["--open"];
  const vite = spawn(process.execPath, [VITE, "--port", String(PAGE_PORT), "--strictPort", ...open], { cwd: FRONTEND, stdio: "inherit" });
  startSolver();

  let restart;
  watch(join(BACKEND, "src", "main", "java"), { recursive: true }, (_, file) => {
    if (!file?.endsWith(".java")) return;
    clearTimeout(restart); // One save is several events
    restart = setTimeout(() => {
      console.log("Java code changed, restarting the solver...");
      startSolver();
    }, 300);
  });

  const stop = () => {
    clearTimeout(restart);
    stopTree(solver);
    stopTree(vite);
    process.exit(0);
  };
  vite.on("exit", stop);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, stop); // SIGHUP: the window was closed
}

await (process.argv.includes("--dev") ? startDev() : startApp());
