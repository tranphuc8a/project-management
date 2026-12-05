import {
  EventListQuerySchema,
  MarkEventsReadSchema,
  NotificationPreferenceUpdateSchema,
  ReportBrowserDeliverySchema,
} from '@dwp/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sendApiError } from '../http/errors';
import { sendMonitoringOperationError } from '../http/monitoring-errors';
import { parseRequest } from '../http/validation';

const NotificationIdParamsSchema = z.object({ id: z.string().min(1) });
const ProjectIdParamsSchema = z.object({ projectId: z.string().min(1) });
const OptionalProjectQuerySchema = z.object({ projectId: z.string().min(1).optional() });

/** Event history, in-app notifications, browser-delivery reports and notification preferences. */
export function registerNotificationRoutes(server: FastifyInstance): void {
  const { notifications, repository } = server.projectsRuntime;

  async function respond(
    request: FastifyRequest,
    reply: FastifyReply,
    work: () => Promise<unknown> | unknown,
  ): Promise<FastifyReply> {
    try {
      return reply.send({ data: await work() });
    } catch (error) {
      if (sendMonitoringOperationError(reply, request, error)) return reply;
      throw error;
    }
  }

  /** The project must exist before a preference is read or written for it. */
  function projectExists(request: FastifyRequest, reply: FastifyReply, projectId: string): boolean {
    if (repository.getProject(projectId)) return true;
    sendApiError(reply, request, 404, 'NOT_FOUND', 'The project was not found.', {
      errorCode: 'PROJECT_NOT_FOUND',
    });
    return false;
  }

  // --- history and list (fixed paths first) ---------------------------------------------------

  server.get('/api/v1/events', (request, reply) => {
    const query = parseRequest(EventListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () => notifications.listEvents(query));
  });

  server.get('/api/v1/notifications', (request, reply) => {
    const query = parseRequest(EventListQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () => notifications.listNotifications(query));
  });

  server.get('/api/v1/notifications/unread-count', (request, reply) => {
    const query = parseRequest(OptionalProjectQuerySchema, request.query, reply, request);
    if (!query) return reply;
    return respond(request, reply, () => ({ unread: notifications.unreadCount(query.projectId) }));
  });

  server.get('/api/v1/notifications/browser-config', (request, reply) => {
    const query = parseRequest(OptionalProjectQuerySchema, request.query, reply, request);
    if (!query) return reply;
    if (query.projectId !== undefined && !projectExists(request, reply, query.projectId)) {
      return reply;
    }
    return respond(request, reply, () => ({
      ...notifications.browserDelivery(query.projectId ?? null),
      preference: notifications.getPreference(query.projectId ?? null),
    }));
  });

  server.post('/api/v1/notifications/read', (request, reply) => {
    const body = parseRequest(MarkEventsReadSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () =>
      body.ids === undefined
        ? notifications.markAllRead(body.projectId)
        : notifications.markRead(body.ids),
    );
  });

  server.post('/api/v1/notifications/:id/browser-delivery', (request, reply) => {
    const params = parseRequest(NotificationIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(ReportBrowserDeliverySchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () =>
      notifications.reportBrowserDelivery(params.id, {
        permission: body.permission,
        ...(body.shown === undefined ? {} : { shown: body.shown }),
      }),
    );
  });

  // --- preferences ----------------------------------------------------------------------------

  server.get('/api/v1/notification-preferences', (request, reply) =>
    respond(request, reply, () => ({
      global: notifications.getPreference(null),
      overrides: notifications
        .listPreferences()
        .filter((preference) => preference.projectId !== null),
    })),
  );

  server.put('/api/v1/notification-preferences', (request, reply) => {
    const body = parseRequest(NotificationPreferenceUpdateSchema, request.body, reply, request);
    if (!body) return reply;
    return respond(request, reply, () => notifications.setPreference(null, body));
  });

  server.get('/api/v1/notification-preferences/:projectId', (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params || !projectExists(request, reply, params.projectId)) return reply;
    return respond(request, reply, () => notifications.getPreference(params.projectId));
  });

  server.put('/api/v1/notification-preferences/:projectId', (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params) return reply;
    const body = parseRequest(NotificationPreferenceUpdateSchema, request.body, reply, request);
    if (!body) return reply;
    if (!projectExists(request, reply, params.projectId)) return reply;
    return respond(request, reply, () => notifications.setPreference(params.projectId, body));
  });

  server.delete('/api/v1/notification-preferences/:projectId', (request, reply) => {
    const params = parseRequest(ProjectIdParamsSchema, request.params, reply, request);
    if (!params || !projectExists(request, reply, params.projectId)) return reply;
    return respond(request, reply, () => notifications.clearPreference(params.projectId));
  });
}
