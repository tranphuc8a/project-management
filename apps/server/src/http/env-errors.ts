import type { ApiErrorCode, EnvironmentErrorCode } from '@dwp/contracts';
import {
  DuplicateEnvKeyError,
  EnvInheritanceCycleError,
  EnvParseError,
  EnvRequiredMissingError,
  InvalidEnvKeyError,
  InvalidEnvValueError,
} from '@dwp/core';
import { EnvImportError, EnvImportNameConflictError } from '@dwp/modules';
import {
  EnvProfileCycleError,
  EnvProfileNameConflictError,
  EnvProfileNotFoundError,
  EnvVariableNotFoundError,
  InvalidEnvironmentInputError,
  SecretDecryptionError,
} from '@dwp/storage';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendApiError } from './errors';

function send(
  reply: FastifyReply,
  request: FastifyRequest,
  status: number,
  code: ApiErrorCode,
  errorCode: EnvironmentErrorCode,
  message: string,
  extra: Record<string, unknown> = {},
): true {
  sendApiError(reply, request, status, code, message, { errorCode, ...extra });
  return true;
}

/** The caller must send `confirm: true` before a secret leaves the portal in plaintext. */
export function sendSecretConfirmationRequired(
  reply: FastifyReply,
  request: FastifyRequest,
  what: 'reveal' | 'export',
): void {
  sendApiError(
    reply,
    request,
    412,
    'CONFIRMATION_REQUIRED',
    what === 'reveal'
      ? 'Revealing a secret is audited and needs an explicit confirmation (confirm: true).'
      : 'Exporting secret values is audited and needs an explicit confirmation (includeSecrets=true and confirm=true).',
    { errorCode: 'CONFIRMATION_REQUIRED', requires: 'confirm' },
  );
}

/**
 * Maps environment-domain errors to API errors; returns false when the error is not one of them.
 * Messages come from the domain errors, which name keys and profile ids but never values.
 */
export function sendEnvironmentOperationError(
  reply: FastifyReply,
  request: FastifyRequest,
  error: unknown,
): boolean {
  if (error instanceof EnvProfileNotFoundError) {
    return send(reply, request, 404, 'NOT_FOUND', 'ENV_PROFILE_NOT_FOUND', error.message);
  }
  if (error instanceof EnvVariableNotFoundError) {
    return send(reply, request, 404, 'NOT_FOUND', 'ENV_VARIABLE_NOT_FOUND', error.message);
  }
  if (error instanceof EnvProfileNameConflictError || error instanceof EnvImportNameConflictError) {
    return send(reply, request, 409, 'CONFLICT', 'ENV_PROFILE_NAME_CONFLICT', error.message);
  }
  if (error instanceof EnvProfileCycleError || error instanceof EnvInheritanceCycleError) {
    return send(reply, request, 409, 'CONFLICT', 'ENV_INHERITANCE_CYCLE', error.message, {
      cycle: [...error.cycle],
    });
  }
  if (error instanceof EnvRequiredMissingError) {
    return send(
      reply,
      request,
      422,
      'VALIDATION_FAILED',
      'ENV_REQUIRED_MISSING',
      `Required environment variables have no value: ${error.keys.join(', ')}.`,
      { keys: [...error.keys] },
    );
  }
  if (error instanceof SecretDecryptionError) {
    return send(
      reply,
      request,
      409,
      'CONFLICT',
      'ENV_SECRET_UNREADABLE',
      'A stored secret could not be decrypted.',
    );
  }
  if (error instanceof EnvImportError) {
    return send(reply, request, 400, 'VALIDATION_FAILED', 'ENV_IMPORT_INVALID', error.message);
  }
  if (error instanceof InvalidEnvironmentInputError) {
    return send(reply, request, 400, 'VALIDATION_FAILED', 'ENV_INVALID', error.message);
  }
  if (
    error instanceof InvalidEnvKeyError ||
    error instanceof InvalidEnvValueError ||
    error instanceof DuplicateEnvKeyError ||
    error instanceof EnvParseError
  ) {
    return send(reply, request, 422, 'VALIDATION_FAILED', 'ENV_INVALID', error.message);
  }
  return false;
}
