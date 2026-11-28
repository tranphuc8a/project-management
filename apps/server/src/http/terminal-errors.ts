import { TERMINAL_ERROR_API_CODE, type TerminalErrorCode } from '@dwp/contracts';
import { TerminalError, UnsupportedTerminalPlatformError } from '@dwp/host';
import {
  TerminalCwdNotAllowedError,
  TerminalLimitError,
  TerminalNoShellError,
  TerminalProjectNotFoundError,
  TerminalSecretEnvError,
  TerminalSessionNotRunningError,
} from '@dwp/modules';
import {
  InvalidTerminalInputError,
  TerminalProfileNameConflictError,
  TerminalProfileNotFoundError,
  TerminalSessionNotFoundError,
} from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

function send(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  errorCode: TerminalErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): true {
  sendApiError(reply, request, status, TERMINAL_ERROR_API_CODE[errorCode], message, {
    errorCode,
    ...extra,
  });
  return true;
}

function sendHostError(reply: FastifyReply, request: FastifyRequest, error: TerminalError): true {
  switch (error.code) {
    case 'INVALID_CWD':
      return send(reply, request, 403, 'TERMINAL_CWD_INVALID', error.message);
    case 'INVALID_SIZE':
      return send(reply, request, 400, 'TERMINAL_INVALID_SIZE', error.message);
    case 'INVALID_INPUT':
      return send(reply, request, 400, 'TERMINAL_INVALID_INPUT', error.message);
    case 'SHELL_UNAVAILABLE':
      // The shell the caller named (or the profile names) is never replaced by another one.
      return send(reply, request, 409, 'TERMINAL_SHELL_UNAVAILABLE', error.message, {
        executable: error.subject ?? null,
        reason: error.reason ?? 'executable_not_found',
      });
    case 'SPAWN_FAILED':
      return send(reply, request, 409, 'TERMINAL_SPAWN_FAILED', error.message, {
        executable: error.subject ?? null,
      });
    case 'PTY_UNAVAILABLE':
      return send(reply, request, 503, 'TERMINAL_PTY_UNAVAILABLE', error.message);
    case 'SESSION_CLOSED':
      return send(reply, request, 409, 'TERMINAL_NOT_RUNNING', error.message);
    case 'DRIVER_DISPOSED':
      return send(reply, request, 503, 'SHUTTING_DOWN', 'The backend is shutting down.');
  }
}

/**
 * Maps terminal-domain errors to API errors (domain code in `error.details.errorCode`); returns
 * false when the error is not one of them. Messages name ids, executables and variable names,
 * never environment values or terminal content.
 */
export function sendTerminalOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof TerminalError) return sendHostError(reply, request, error);
  if (error instanceof UnsupportedTerminalPlatformError) {
    return send(reply, request, 501, 'TERMINAL_UNSUPPORTED_PLATFORM', error.message);
  }
  if (error instanceof TerminalSessionNotFoundError) {
    return send(reply, request, 404, 'TERMINAL_NOT_FOUND', error.message, {
      sessionId: error.sessionId,
    });
  }
  if (error instanceof TerminalProfileNotFoundError) {
    return send(reply, request, 404, 'TERMINAL_PROFILE_NOT_FOUND', error.message, {
      profileId: error.profileId,
    });
  }
  if (error instanceof TerminalProjectNotFoundError) {
    return send(reply, request, 404, 'TERMINAL_PROJECT_NOT_FOUND', error.message, {
      projectId: error.projectId,
    });
  }
  if (error instanceof TerminalProfileNameConflictError) {
    return send(reply, request, 409, 'TERMINAL_PROFILE_NAME_CONFLICT', error.message);
  }
  if (error instanceof InvalidTerminalInputError) {
    return send(reply, request, 422, 'TERMINAL_PROFILE_INVALID', error.message);
  }
  if (error instanceof TerminalSecretEnvError) {
    return send(reply, request, 422, 'TERMINAL_PROFILE_SECRET_ENV', error.message, {
      names: error.names,
    });
  }
  if (error instanceof TerminalCwdNotAllowedError) {
    return send(reply, request, 403, 'TERMINAL_CWD_NOT_ALLOWED', error.message, {
      projectId: error.projectId,
    });
  }
  if (error instanceof TerminalNoShellError) {
    return send(reply, request, 409, 'TERMINAL_NO_SHELL', error.message);
  }
  if (error instanceof TerminalLimitError) {
    return send(reply, request, 409, 'TERMINAL_LIMIT_REACHED', error.message, {
      limit: error.limit,
    });
  }
  if (error instanceof TerminalSessionNotRunningError) {
    return send(reply, request, 409, 'TERMINAL_NOT_RUNNING', error.message, {
      sessionId: error.sessionId,
      state: error.state,
    });
  }
  return false;
}
