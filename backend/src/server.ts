import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { spawn } from 'child_process';

import { RepoService } from './repository/repoService';
import { KeywordService } from './repository/keywordService';
import { AiPlannerService } from './ai/aiPlannerService';
import { AiVerifyService } from './ai/aiVerifyService';
import { LlmClient } from './ai/llmClient';
import { AdbService } from './adb/adbService';
import { TestRunnerService } from './runner/testRunnerService';
import { AppiumService } from './appium/appiumService';

import { createAdbRouter } from './routes/adbRoutes';
import { createDeviceMirrorRouter } from './routes/deviceMirrorRoutes';
import { createAiRouter } from './routes/aiRoutes';
import { createTestRunnerRouter } from './routes/testRunnerRoutes';

// Cargar .env de backend o de la raíz del proyecto
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const app = express();
app.use(express.json());

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

const workspaceRoot = path.resolve(__dirname, '../../workspace');
const repoService = new RepoService(workspaceRoot);
const keywordService = new KeywordService(workspaceRoot);
const aiPlannerService = new AiPlannerService(undefined, repoService, keywordService);
const aiVerifyService = new AiVerifyService();
const llmClient = new LlmClient();
const adbService = new AdbService();
const testRunnerService = new TestRunnerService(workspaceRoot, '', repoService);
const appiumService = new AppiumService();

// Montar Routers modulares
app.use(createAdbRouter(adbService));
app.use(createDeviceMirrorRouter());
app.use(createAiRouter(llmClient, aiPlannerService, aiVerifyService, appiumService, adbService, workspaceRoot));
app.use(createTestRunnerRouter(repoService, keywordService, testRunnerService, appiumService, workspaceRoot));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const { url } = request;
  if (url && url.startsWith('/ws/screen')) {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket) => {
  let adbProcess: ReturnType<typeof spawn> | null = null;

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message.toString());
      if (data?.type === 'start') {
        const serial = typeof data.serial === 'string' ? data.serial.trim() : '';
        const adbBin = process.env.ADB_PATH || 'adb';
        const args = serial
          ? ['-s', serial, 'exec-out', 'screenrecord', '--output-format=h264', '-']
          : ['exec-out', 'screenrecord', '--output-format=h264', '-'];

        if (adbProcess) {
          try {
            adbProcess.kill('SIGKILL');
          } catch {
            // ignore
          }
        }

        adbProcess = spawn(adbBin, args, { stdio: ['ignore', 'pipe', 'ignore'] });

        adbProcess.stdout?.on('data', (chunk: Buffer) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(chunk);
          }
        });

        adbProcess.on('error', (err) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'error', error: err.message }));
          }
        });

        adbProcess.on('exit', () => {
          // stream finished
        });
      } else if (data?.type === 'stop') {
        if (adbProcess) {
          try {
            adbProcess.kill('SIGKILL');
          } catch {
            // ignore
          }
          adbProcess = null;
        }
      }
    } catch {
      // ignore
    }
  });

  ws.on('close', () => {
    if (adbProcess) {
      try {
        adbProcess.kill('SIGKILL');
      } catch {
        // ignore
      }
      adbProcess = null;
    }
  });
});

const PORT = process.env.PORT || 3001;

server.listen(Number(PORT), () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
  console.log(`WebSocket screen streaming active on ws://localhost:${PORT}/ws/screen`);
});
