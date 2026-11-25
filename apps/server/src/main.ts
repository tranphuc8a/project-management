import { loadServerConfig } from './config';
import { buildServer } from './server';

const config = loadServerConfig();
const server = await buildServer(config);

await server.listen({
  host: config.host,
  port: config.port,
});
