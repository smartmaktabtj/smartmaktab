// Local runs can point Playwright at any compatible Chromium with
// SM_CHROMIUM_EXECUTABLE plus SM_CHROMIUM_LD_LIBRARY_PATH for its bundled
// shared libraries (this sandbox cannot download Playwright's own browser).
// CI leaves both variables unset and uses the browser it installed.
import { chromium as playwrightChromium, devices } from 'playwright';

const executablePath = process.env.SM_CHROMIUM_EXECUTABLE;
const libraryPath = process.env.SM_CHROMIUM_LD_LIBRARY_PATH;
const environment = executablePath || libraryPath
  ? { ...process.env, ...(libraryPath ? { LD_LIBRARY_PATH: [libraryPath, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') } : {}) }
  : undefined;

const launch = (options = {}) => playwrightChromium.launch({
  ...options,
  ...(executablePath ? { executablePath, args: ['--no-sandbox', ...(options.args ?? [])] } : {}),
  ...(environment ? { env: environment } : {}),
});

export const chromium = Object.assign(Object.create(Object.getPrototypeOf(playwrightChromium)), playwrightChromium, { launch });
export { devices };

// A persistent profile: the browser keeps its own directory on disk, so closing the context and
// opening a new one over the same directory is a real restart (a new browser process), not a
// page reload. Used to check that local work survives the application being closed.
export const launchPersistent = (profileDir, options = {}) => playwrightChromium.launchPersistentContext(profileDir, {
  ...options,
  ...(executablePath ? { executablePath, args: ['--no-sandbox', ...(options.args ?? [])] } : {}),
  ...(environment ? { env: environment } : {}),
});
