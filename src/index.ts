import express from "express";
import { createApp } from "./create-app.js";

// Vercel detects this default-exported Express app and serves all paths through
// one Node.js Function. Express keeps the original URL and body middleware order.
const app = express();
app.use(createApp({ connectDatabasePerRequest: true }));

export default app;
