// Preloaded into every test process and the CLI/MCP children they start.
// Any attempt to resolve a name, open a socket or send a datagram throws and is recorded.
import dgram from "node:dgram";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import { syncBuiltinESMExports } from "node:module";

function refuse(what) {
  return () => {
    if (process.env.RELAY_NET_LOG) fs.appendFileSync(process.env.RELAY_NET_LOG, `${what}\n`);
    throw new Error(`TEST NETWORK GUARD: blocked ${what}`);
  };
}
net.Socket.prototype.connect = refuse("connect");
net.Server.prototype.listen = refuse("listen");
dns.lookup = refuse("lookup");
dns.promises.lookup = refuse("lookup");
dgram.Socket.prototype.bind = refuse("bind");
dgram.Socket.prototype.send = refuse("send");
syncBuiltinESMExports();
