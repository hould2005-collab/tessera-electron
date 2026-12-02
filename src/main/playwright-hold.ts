// Imported first by index.ts, so the hook is there before anything slow is evaluated.
//
// Playwright's Electron loader holds `ready` until Playwright has attached (`__playwright_run`),
// so no window races its attaching. A packaged build can't be given the loader, so in a test that
// launches one (TESSERA_PROFILE=test and TESSERA_TEST_PLAYWRIGHT=1) the app holds its start the
// same way. Set by hand outside Playwright, the app would wait for ever: nothing calls the hook.

export const playwrightAttached: Promise<void> =
  process.env.TESSERA_PROFILE === 'test' && process.env.TESSERA_TEST_PLAYWRIGHT === '1'
    ? new Promise((resolve) => { Object.assign(globalThis, { __playwright_run: resolve }); })
    : Promise.resolve();
