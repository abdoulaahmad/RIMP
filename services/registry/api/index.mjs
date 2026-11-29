// Vercel function entry. The registry itself is bundled into ../dist by `npm run build`.
import { handler } from "../dist/registry.mjs";

export default { fetch: handler };
