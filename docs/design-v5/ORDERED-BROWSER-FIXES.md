# Ordered browser/phone follow-up

This change follows the four remembered Documents tabs. It does not deploy the website, write production data, or build EXE/APK.

## Implemented

1. Removed the disabled unpublished-Android download row.
2. Added **Сабт дар дастгоҳ** beside the editor's existing system-save action. Downloads sanitized UTF-8 HTML with the current text, tables, font choices, A4 orientation and margins. The extension is honestly `.html`, not a renamed DOCX. An ASCII filename preserves the extension in Chromium builds that discard non-ASCII download names. Protected fields-only/native-only templates do not expose this export.
3. Increased desktop portal quotation and news typography only when the host viewport exceeds 960px. Mobile typography is unchanged.
4. Cabinet picker loads the registered school bootstrap instead of generating schools 1–88. Startup no longer appends unregistered local custom/demo schools to its catalog. Load failure is shown without falling back to fake schools. Verified director membership restores the verified organization and locks both cabinet and cloud organization selectors; the handler also refuses another organization. Selection during ordinary registration remains available. Existing backend membership RLS/grants are unchanged: this patch does **not** add a self-service membership reassignment API. Later cabinet selection sets workspace/navigation context, not new server membership. Administrative transfers remain separate.
5. Approved receipt cards use explicit theme-aware foreground/background and status colors.
6–7. Phone branding, position and school share the compact header; notification/update/theme controls are 28px.
8. Phone Aliya is a body-level full-screen modal with loaded application content, not an offset desktop split dock. Desktop docking is retained.
9. Phone library is a page with its own Back header, without the extra My Books/Folders button or outer app header. Both the page **and iframe** fill the available viewport; an acceptance assertion prevents the iframe's default 150px height from returning.
10. Phone editor actions wrap into compact visible rows rather than extending off-screen. Ribbon controls remain horizontally scrollable; A4 document geometry is unchanged.
11. Reset-password credentials appear inside the issuing user modal, with a copy button. Reset credentials are not also left in the behind-modal card; close/user-change clears the modal secret. New-account issuance still uses its original separate workflow. Cross-account and parked-record informational notices have close controls and readable full-width text. Dismissal is in-memory and does not change ownership, access checks, or stored account bindings.

## Scope / limits

- Device export is HTML, **not DOCX**. Browser download delivery is tested; a download is not proof that a user retained or opened the file on every phone OS.
- School lock tests cover ordinary controls and handler invocation with synthetic verified membership. No production authority verification or school reassignment was performed.
- Assistant layout tests load the real local iframe interface with mocked cloud context. They do not attest availability/quality of the external AI service.
- The legacy `tests/cabinets.browser.mjs` demo-a/demo-b onboarding scenario is not part of this acceptance set: it assumes obsolete visible intake and fake-school selection. The current 24-cabinet runtime and role profile tests cover registered-school flows instead.

## Reproduction

Start `python3 scripts/preview.py --host 0.0.0.0 --port 4180` **after** rebuilding hashed assets (preview public routes are discovered at server startup).

```sh
python3 scripts/build_startup.py
python3 scripts/build_role_profiles.py
node --test tests/*.test.mjs
node --test tests/ordered-fixes.browser.mjs tests/compact-workspace.browser.mjs tests/role-profiles.browser.mjs tests/design-v5.browser.mjs tests/design-v5-screens.browser.mjs tests/redesign-documents.browser.mjs tests/tajik-responsive.browser.mjs tests/aliya-admin-polish.browser.mjs tests/document-library.browser.mjs tests/cabinet-runtime.browser.mjs
```

Browser executable configuration is environment-specific. Acceptance screenshots and TAP logs stay ignored under `.cache/`; generated test packages are not deliverables.

## Results

After the last asset rebuild:

- **317/317 unit tests passed**, `.cache/ordered-verified-unit.tap`.
- **52/52 browser tests passed** across the ten suites in the command above, `.cache/ordered-verified-browser.tap`. Includes all 24 cabinet initializations, phone and desktop layouts, verified-school handler guard, actual downloaded file contents, in-modal password issuance/clearing, notice dismissal, and receipt colors.
- Startup and role generators rerun without a tracked diff; `git diff --check` clean.
- Visually reviewed 390px loaded library/Aliya, compact phone header/editor and 1440px Home/receipt screenshots.

Earlier iterations exposed and fixed off-screen editor actions, non-ASCII filename extension loss, and the 150px library iframe. Do not treat earlier failed/interrupted runs as the final outcome.
