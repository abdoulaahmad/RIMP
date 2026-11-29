#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.ts";

// Standard output carries the protocol. Nothing else may be written to it.
await createServer().connect(new StdioServerTransport());
