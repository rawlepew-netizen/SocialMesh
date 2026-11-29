import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {WebSocketServer, WebSocket} from 'ws';
import {createServer as createViteServer} from 'vite';
import {
  generateColorObjectCallsign,
  isPrivateBandId,
  isValidBandId,
  type BandId,
  type MeshNode,
  type MeshPacket,
} from './src/lib/bands.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

interface ConnectedClient {
  ws: WebSocket;
  node: MeshNode;
}

// Ephemeral RAM-only mesh bubble state (zero disk, zero database, zero cloud persistence)
const connectedClients = new Map<string, ConnectedClient>();
const ephemeralPackets = new Map<string, MeshPacket>();

function getTakenCallsigns(excludeDeviceId?: string): Set<string> {
  const taken = new Set<string>();
  for (const [id, client] of connectedClients.entries()) {
    if (id !== excludeDeviceId) {
      taken.add(client.node.callsign.toLowerCase());
    }
  }
  return taken;
}

function purgePrivateBandIfEmpty(bandId: BandId): void {
  if (!isPrivateBandId(bandId)) return;
  for (const client of connectedClients.values()) {
    if (client.node.bandId === bandId) {
      return; // Still has at least 1 active connected node
    }
  }
  // Zero nodes remain in this private band -> ceases to exist immediately
  for (const [id, pkt] of ephemeralPackets.entries()) {
    if (pkt.bandId === bandId) {
      ephemeralPackets.delete(id);
    }
  }
}

function getActivePacketsForBand(bandId: BandId): MeshPacket[] {
  const now = Date.now();
  const active: MeshPacket[] = [];
  for (const [id, pkt] of ephemeralPackets.entries()) {
    if (pkt.expiresAt <= now) {
      ephemeralPackets.delete(id);
    } else if (pkt.bandId === bandId) {
      active.push(pkt);
    }
  }
  return active.sort((a, b) => a.createdAt - b.createdAt);
}

function broadcastPacketToBand(packet: MeshPacket): void {
  const raw = JSON.stringify({type: 'mesh:packet', packet});
  for (const client of connectedClients.values()) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    // Private hidden bands only route to nodes tuned to that exact private band
    if (isPrivateBandId(packet.bandId) && client.node.bandId !== packet.bandId) {
      continue;
    }
    client.ws.send(raw);
  }
}

// Sweep expired ephemeral packets from RAM every 2 seconds
setInterval(() => {
  const now = Date.now();
  let removed = 0;
  for (const [id, pkt] of ephemeralPackets.entries()) {
    if (pkt.expiresAt <= now) {
      ephemeralPackets.delete(id);
      removed++;
    }
  }
  if (removed > 0) {
    const msg = JSON.stringify({type: 'mesh:purge_expired', now});
    for (const client of connectedClients.values()) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(msg);
      }
    }
  }
}, 2000);

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  // Ephemeral WebSocket Mesh Relay on /mesh-ws (no disk or cloud storage)
  const wss = new WebSocketServer({noServer: true});

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url ?? '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname === '/mesh-ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (ws) => {
    let registeredDeviceId: string | null = null;

    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }

      const type = msg.type;

      if (type === 'node:register') {
        const rawId = typeof msg.deviceId === 'string' ? msg.deviceId.trim().slice(0, 48) : '';
        if (!rawId) return;

        let finalDeviceId = rawId;
        if (connectedClients.has(finalDeviceId)) {
          let idx = 2;
          while (connectedClients.has(`${rawId}#${idx}`)) {
            idx++;
          }
          finalDeviceId = `${rawId}#${idx}`;
        }

        const requestedBand =
          typeof msg.bandId === 'string' && isValidBandId(msg.bandId) ? msg.bandId : 'public';
        const requestedName =
          typeof msg.requestedCallsign === 'string' ? msg.requestedCallsign.trim().slice(0, 24) : '';
        const transport =
          msg.transport === 'ble-mesh' || msg.transport === 'local-bus' ? msg.transport : 'mesh-ws';

        const taken = getTakenCallsigns(finalDeviceId);
        let assignedCallsign = requestedName;
        let nameConflict = false;

        if (!assignedCallsign || assignedCallsign.length < 2 || taken.has(assignedCallsign.toLowerCase())) {
          if (assignedCallsign && taken.has(assignedCallsign.toLowerCase())) {
            nameConflict = true;
          }
          assignedCallsign = generateColorObjectCallsign(taken, finalDeviceId);
        }

        const node: MeshNode = {
          deviceId: finalDeviceId,
          callsign: assignedCallsign,
          bandId: requestedBand,
          joinedAt: Date.now(),
          hops: 1,
          transport,
          talking: false,
          muted: Boolean(msg.muted),
        };

        registeredDeviceId = finalDeviceId;
        connectedClients.set(finalDeviceId, {ws, node});

        ws.send(
          JSON.stringify({
            type: 'mesh:welcome',
            deviceId: finalDeviceId,
            callsign: assignedCallsign,
            nameConflictResolved: nameConflict,
            packets: getActivePacketsForBand(node.bandId),
          })
        );
        return;
      }

      if (!registeredDeviceId) return;
      const client = connectedClients.get(registeredDeviceId);
      if (!client) return;

      if (type === 'node:rename') {
        const rawNewName = typeof msg.newCallsign === 'string' ? msg.newCallsign.trim() : '';
        const cleanName = rawNewName.replace(/\s+/g, ' ').slice(0, 24);
        if (cleanName.length < 2) {
          ws.send(
            JSON.stringify({
              type: 'node:rename_result',
              ok: false,
              error: 'El nombre clave debe tener al menos 2 caracteres.',
            })
          );
          return;
        }

        const taken = getTakenCallsigns(registeredDeviceId);
        if (taken.has(cleanName.toLowerCase())) {
          ws.send(
            JSON.stringify({
              type: 'node:rename_result',
              ok: false,
              error: `El nombre "${cleanName}" ya está registrado en esta burbuja mesh.`,
            })
          );
          return;
        }

        client.node.callsign = cleanName;
        ws.send(
          JSON.stringify({
            type: 'node:rename_result',
            ok: true,
            callsign: cleanName,
          })
        );
        return;
      }

      if (type === 'node:band') {
        if (typeof msg.bandId === 'string' && isValidBandId(msg.bandId)) {
          const prevBand = client.node.bandId;
          client.node.bandId = msg.bandId;
          client.node.talking = false;
          if (prevBand !== msg.bandId) {
            purgePrivateBandIfEmpty(prevBand);
          }
          // Send active ephemeral packets for newly tuned band (useful for active private bands)
          ws.send(
            JSON.stringify({
              type: 'mesh:band_sync',
              bandId: msg.bandId,
              packets: getActivePacketsForBand(msg.bandId),
            })
          );
        }
        return;
      }

      if (type === 'node:state') {
        if (typeof msg.muted === 'boolean') {
          client.node.muted = msg.muted;
        }
        return;
      }

      if (type === 'mesh:packet') {
        const rawPkt = msg.packet as Partial<MeshPacket> | undefined;
        if (!rawPkt || typeof rawPkt.id !== 'string' || typeof rawPkt.bandId !== 'string') return;
        if (!isValidBandId(rawPkt.bandId)) return;
        // Enforce single-band transmission: node can only transmit on its currently active band
        if (rawPkt.bandId !== client.node.bandId) return;
        if (rawPkt.kind !== 'voice' && rawPkt.kind !== 'photo' && rawPkt.kind !== 'amber') return;

        if (ephemeralPackets.has(rawPkt.id)) return;

        const ttlSeconds = Math.min(180, Math.max(10, Number(rawPkt.ttlSeconds) || 45));
        const now = Date.now();
        const packet: MeshPacket = {
          id: rawPkt.id,
          kind: rawPkt.kind,
          bandId: rawPkt.bandId,
          senderDeviceId: registeredDeviceId,
          senderCallsign: client.node.callsign,
          createdAt: now,
          expiresAt: now + ttlSeconds * 1000,
          ttlSeconds,
          hops: Math.max(1, Number(rawPkt.hops) || 1),
          relayPath: Array.isArray(rawPkt.relayPath)
            ? rawPkt.relayPath.slice(0, 6).map(String)
            : [client.node.callsign],
          encrypted: Boolean(rawPkt.encrypted),
          iv: typeof rawPkt.iv === 'string' ? rawPkt.iv : undefined,
          ciphertext: typeof rawPkt.ciphertext === 'string' ? rawPkt.ciphertext : undefined,
          plainPayload: typeof rawPkt.plainPayload === 'string' ? rawPkt.plainPayload : undefined,
          mimeType: typeof rawPkt.mimeType === 'string' ? rawPkt.mimeType : undefined,
          durationMs: typeof rawPkt.durationMs === 'number' ? rawPkt.durationMs : undefined,
        };

        ephemeralPackets.set(packet.id, packet);
        broadcastPacketToBand(packet);
        return;
      }
    });

    ws.on('close', () => {
      if (registeredDeviceId && connectedClients.get(registeredDeviceId)?.ws === ws) {
        const oldBand = connectedClients.get(registeredDeviceId)!.node.bandId;
        connectedClients.delete(registeredDeviceId);
        purgePrivateBandIfEmpty(oldBand);
      }
    });
  });

  // Minimal stealth health check (zero stored data, zero node/band leakage)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      mode: 'ephemeral-ram-mesh',
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: {
          server,
        },
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`mesh chat ephemeral relay listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start mesh chat server:', err);
  process.exit(1);
});
