import { chromium } from '@playwright/test';
const [key, out, w] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: Number(w||1440), height: 900 } });
await p.goto('http://localhost:62658/?key=' + key); await p.waitForTimeout(800);
await p.goto('http://localhost:62658/'); await p.waitForTimeout(1500);
await p.screenshot({ path: out, fullPage: true }); await b.close();
