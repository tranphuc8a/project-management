import { RealtimeClientMessageSchema } from '@dwp/contracts';
import type { FastifyInstance } from 'fastify';
import { ExecutionInputChannel } from './execution-socket';
import { isTerminalTopic, TerminalSocketChannel } from './terminal-socket';

export function isAllowedTopic(topic: string): boolean {
  return (
    topic === 'system' ||
    topic === 'notifications' ||
    topic === 'executions' ||
    topic === 'workspaces' ||
    topic === 'workflows' ||
    topic === 'terminals' ||
    /^(execution|terminal|workflow|workspace|workflow-run):[a-zA-Z0-9._-]+$/.test(topic)
  );
}

export function registerRealtimeRoutes(server: FastifyInstance): void {
  server.get('/ws', { websocket: true }, (socket) => {
    const unsubscribeByTopic = new Map<string, () => void>();
    const hello = server.realtimeHub.publish('system', 'server.hello', {
      bootId: server.bootId,
    });
    socket.send(JSON.stringify(hello));

    const terminalChannel = new TerminalSocketChannel(server.projectsRuntime.terminals, socket);

    // Keystrokes for `tty` executions; follows the same subscriptions as the hub topics above.
    const executionChannel = new ExecutionInputChannel(
      server.projectsRuntime.executions,
      socket,
      (topic) => unsubscribeByTopic.has(topic),
      { log: server.log },
    );

    const unsubscribe = (topic: string) => {
      unsubscribeByTopic.get(topic)?.();
      unsubscribeByTopic.delete(topic);
      terminalChannel.detach(topic);
    };

    socket.on('message', (message) => {
      let payload: unknown;
      try {
        payload = JSON.parse(message.toString());
      } catch {
        socket.close(1007, 'Expected a JSON message.');
        return;
      }

      const parsed = RealtimeClientMessageSchema.safeParse(payload);
      if (!parsed.success) {
        socket.close(1008, 'Unsupported realtime message.');
        return;
      }

      const clientMessage = parsed.data;
      if (clientMessage.type === 'ping') {
        socket.send(JSON.stringify({ type: 'pong' }));
        return;
      }

      if (!isAllowedTopic(clientMessage.topic)) {
        socket.close(1008, 'Unsupported realtime topic.');
        return;
      }

      if (clientMessage.type === 'terminal_input') {
        terminalChannel.input(clientMessage.topic, clientMessage.data);
        return;
      }
      if (clientMessage.type === 'terminal_resize') {
        terminalChannel.resize(clientMessage.topic, clientMessage.cols, clientMessage.rows);
        return;
      }

      if (clientMessage.type === 'execution_input') {
        executionChannel.input(clientMessage.topic, clientMessage.data);
        return;
      }
      if (clientMessage.type === 'execution_resize') {
        executionChannel.resize(clientMessage.topic, clientMessage.cols, clientMessage.rows);
        return;
      }

      if (isTerminalTopic(clientMessage.topic)) {
        // Terminal output is not replayed by the hub: the session's scrollback is (see the channel).
        if (clientMessage.type === 'unsubscribe') {
          terminalChannel.detach(clientMessage.topic);
        } else {
          terminalChannel.attach(
            clientMessage.topic,
            clientMessage.type === 'resume' ? clientMessage.afterSeq : undefined,
          );
        }
        return;
      }

      if (clientMessage.type === 'unsubscribe') {
        unsubscribe(clientMessage.topic);
        return;
      }

      if (!unsubscribeByTopic.has(clientMessage.topic)) {
        const stopListening = server.realtimeHub.subscribe(clientMessage.topic, (event) => {
          if (socket.readyState === 1) {
            socket.send(JSON.stringify(event));
          }
        });
        unsubscribeByTopic.set(clientMessage.topic, stopListening);
      }

      if (clientMessage.type === 'resume') {
        const result = server.realtimeHub.resume(clientMessage.topic, clientMessage.afterSeq);
        if (result.snapshotRequired) {
          socket.send(
            JSON.stringify({
              type: 'resync_required',
              topic: clientMessage.topic,
              bootId: server.bootId,
            }),
          );
          return;
        }

        for (const event of result.events) {
          socket.send(JSON.stringify(event));
        }
      }
    });

    socket.on('close', () => {
      for (const topic of [...unsubscribeByTopic.keys()]) {
        unsubscribe(topic);
      }
      terminalChannel.dispose();
      executionChannel.dispose();
    });
    socket.on('error', (error) => {
      server.log.warn({ err: error }, 'Realtime socket closed with an error.');
    });
  });
}
