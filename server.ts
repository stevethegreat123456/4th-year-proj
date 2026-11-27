import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { Server } from "socket.io";
import { createServer } from "http";
import cors from "cors";
import dotenv from "dotenv";
import { startBotEngine, initBot } from "./src/server/botEngine.ts";
import { initSupabase } from "./src/server/supabase.ts";
import { analyzeBacktestWithGemini } from "./src/server/geminiAnalyst.ts";
import {
  buildCandleStatePayload,
  getStoredCandleSeries,
  startCandleSyncService,
  triggerIncrementalCandleSync,
  updateAltCandleConfig,
} from "./src/server/candleSyncService.ts";
import {
  ALL_CANDLE_TIMEFRAMES,
  ALL_MARKET_SYMBOLS,
  type CandleTimeframe,
} from "./src/utils/marketCatalog.ts";

dotenv.config();

async function startServer() {
  initSupabase();
  await initBot();
  
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" }
  });

  // API routes FIRST
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/ping", (req, res) => {
    res.send("Bot is running!");
  });

  // Client configuration (Runtime App ID from environment variable)
  app.get("/api/config", (req, res) => {
    res.json({
      appId: process.env.DERIV_APP_ID || process.env.VITE_DERIV_APP_ID || "1089"
    });
  });

  // Server-side Gemini AI backtest risk & market selection endpoint
  app.post("/api/backtest/ai-analyze", async (req, res) => {
    const { config, results } = req.body || {};
    if (!config || !Array.isArray(results) || results.length === 0) {
      return res.status(400).json({ error: "Missing backtest config or market results." });
    }

    try {
      const analysis = await analyzeBacktestWithGemini({ config, results });
      return res.json({ analysis });
    } catch (err: any) {
      console.error("Backtest AI analysis error:", err);
      const status = err?.statusCode || err?.status || 500;
      const message =
        status === 400 || status === 403
          ? "Gemini API authentication failed. Please verify GEMINI_API_KEY in Settings > Secrets."
          : status === 429
            ? "Gemini API quota exceeded. Please retry shortly or check your billing tier in Settings > Secrets."
            : err?.message || "Failed to generate AI backtest analysis.";
      return res.status(status).json({ error: message });
    }
  });

  // Deriv OAuth 2.0 PKCE token exchange & refresh endpoint
  app.post("/api/deriv/oauth/token", async (req, res) => {
    const { grant_type, code, code_verifier, refresh_token, client_id, redirect_uri } = req.body || {};
    const grantType = grant_type || "authorization_code";

    if (!client_id) {
      return res.status(400).json({ error: "Missing required parameter: client_id" });
    }

    try {
      const formParams = new URLSearchParams();
      formParams.append("grant_type", grantType);
      formParams.append("client_id", String(client_id));

      if (grantType === "refresh_token") {
        if (!refresh_token) {
          return res.status(400).json({ error: "Missing required parameter: refresh_token" });
        }
        formParams.append("refresh_token", String(refresh_token));
      } else {
        if (!code || !code_verifier) {
          return res.status(400).json({ error: "Missing required parameters (code, code_verifier)" });
        }
        formParams.append("code", String(code));
        formParams.append("code_verifier", String(code_verifier));
        if (redirect_uri) {
          formParams.append("redirect_uri", String(redirect_uri));
        }
      }

      const tokenRes = await fetch("https://auth.deriv.com/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: formParams.toString()
      });

      const text = await tokenRes.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: "invalid_response", error_description: text };
      }
      return res.status(tokenRes.status).json(data);
    } catch (err: any) {
      console.error("Deriv OAuth token exchange error:", err);
      return res.status(500).json({ error: err.message || "Failed to exchange token with Deriv" });
    }
  });

  // Alternating Candle Sequence strategy API routes
  app.get("/api/candles/state", (req, res) => {
    res.json(buildCandleStatePayload());
  });

  app.get("/api/candles/series", async (req, res) => {
    const symbol = String(req.query.symbol || "R_100");
    const timeframe = String(req.query.timeframe || "5m") as CandleTimeframe;
    const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 200));

    if (!ALL_MARKET_SYMBOLS.includes(symbol as any)) {
      return res.status(400).json({ error: `Unsupported symbol: ${symbol}` });
    }
    if (!ALL_CANDLE_TIMEFRAMES.includes(timeframe)) {
      return res.status(400).json({ error: `Unsupported timeframe: ${timeframe}` });
    }

    try {
      const candles = await getStoredCandleSeries(symbol, timeframe, limit);
      return res.json({ symbol, timeframe, candles });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed reading stored candles" });
    }
  });

  app.post("/api/candles/config", async (req, res) => {
    try {
      const config = await updateAltCandleConfig(req.body || {});
      return res.json({ config, payload: buildCandleStatePayload() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed updating candle config" });
    }
  });

  app.post("/api/candles/sync", async (req, res) => {
    try {
      const { symbols, timeframes, config } = req.body || {};
      if (config && typeof config === "object") {
        await updateAltCandleConfig(config);
      }
      const status = await triggerIncrementalCandleSync({ symbols, timeframes });
      return res.json({ status, payload: buildCandleStatePayload() });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || "Failed triggering incremental sync" });
    }
  });

  // Start the underlying engine with socket.io and candle incremental sync
  startBotEngine(io);
  await startCandleSyncService(io);

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    app.get('*', async (req, res, next) => {
      const url = req.originalUrl;
      try {
        const fs = await import('fs');
        let template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ 'Content-Type': 'text/html' }).end(template);
      } catch (e) {
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
