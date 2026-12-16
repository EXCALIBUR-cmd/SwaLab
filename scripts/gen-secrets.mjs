// Prints fresh random secrets for .env.local and Vercel. Run once per environment:
//   npm run secrets
// Never commit the output. Use different values for local, preview and production.
import { randomBytes } from "node:crypto";
console.log(`PIN_PEPPER=${randomBytes(48).toString("base64url")}`);
console.log(`DATA_KEY=${randomBytes(32).toString("base64")}`);
console.log(`CRON_SECRET=${randomBytes(32).toString("base64url")}`);
