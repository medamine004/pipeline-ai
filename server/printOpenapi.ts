// Writes the OpenAPI document: node server/printOpenapi.ts > docs/openapi.json
import { openApiDocument } from "../src/core/openapi.ts";
process.stdout.write(`${JSON.stringify(openApiDocument(), null, 2)}\n`);
