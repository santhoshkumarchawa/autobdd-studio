# AutoBDD Studio — Automation Code Generator & Flexible Converter

A full-stack application that inspects live web Application URLs (or HTML/DOM snapshots), synthesizes resilient, scored XPaths, parses Gherkin `.feature` files, and generates downloadable **Page Object Model (POM)** + **Step Definition** + **Secured TestData** frameworks across 7 automation stacks:

- **Playwright + TypeScript** (Cucumber-js BDD + POM)
- **Playwright + Java** (Cucumber 7 + Maven + POM)
- **Playwright + Python** (Behave + POM)
- **Selenium + Java** (Cucumber 7 + Selenium 4 + Maven + POM)
- **Selenium + Python** (Behave + Selenium 4 + POM)
- **Selenium + TypeScript** (Cucumber-js + `selenium-webdriver` + POM)
- **UFT + VBScript** (Hybrid Framework: VBScript Page Classes, XPath Descriptive Programming, RegExp BDD Step Dispatcher, `FrameworkCore.vbs`, `SecureDataHelper.vbs`, `Environment.xml`, `DriverScript.vbs`)

## Key Capabilities
- **Smart URL & DOM XPath Analyzer**: Uses headless Chrome/Edge via `playwright-core` (with HTTP fetch & HTML snapshot fallbacks), detects dynamic/brittle IDs (`mui-*`, `:r*:`, UUIDs), prioritizes `data-testid`, stable `@id`, `@name`, `@aria-label`, `@placeholder`, label associations, and verifies XPath uniqueness (`matches === 1`).
- **Secured TestData**: Auto-detects sensitive fields (`password`, `token`, `secret`, `ssn`, `cvv`, `pin`) and protects them via **AES-256-GCM (`ENC(...)`)**, **Environment Variables (`.env`)**, or **Vault References (`VAULT://`)**, generating runtime decrypt/resolve helpers in TS, Java, Python, and VBScript.
- **Flexible Code Converter**: Paste existing Selenium, Playwright, or UFT code to auto-detect and convert across any of the 7 supported target frameworks.
- **Downloadable Project Archives**: Preview every generated file in the built-in IDE viewer and download individual files or the entire framework as a `.zip` bundle.

## Running Locally
```bash
npm install
npm run dev
```
- UI: `http://localhost:5173`
- API: `http://localhost:4000`

Or run production build:
```bash
npm run build
npm start
```
