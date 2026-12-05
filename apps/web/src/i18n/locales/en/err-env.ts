import type { Dictionary } from '../../types';
import type { errEnv as viErrEnv } from '../vi/err-env';

export const errEnv: Dictionary<typeof viErrEnv> = {
  'err.ENV_PROFILE_NAME_CONFLICT.title': 'Profile name already exists',
  'err.ENV_PROFILE_NAME_CONFLICT.desc':
    'A profile with this name already exists. Choose another name (when importing a file: turn on “Rename automatically”).',
  'err.ENV_INHERITANCE_CYCLE.title': 'Inheritance creates a cycle',
  'err.ENV_INHERITANCE_CYCLE.desc':
    'A profile cannot inherit in a loop{cycleSuffix}. Choose another parent profile.',
  'err.ENV_REQUIRED_MISSING.title': 'Required variable missing',
  'err.ENV_REQUIRED_MISSING.desc': '{missingPrefix}Enter a value for these variables.',
  'err.ENV_SECRET_UNREADABLE.title': 'The secret cannot be read',
  'err.ENV_SECRET_UNREADABLE.desc':
    'The secret could not be decrypted (the encryption key changed or was lost). Enter the secret value again and save.',
  'err.ENV_IMPORT_INVALID.title': 'The import file is not valid',
  'err.ENV_IMPORT_INVALID.desc': '{message}',
  'err.ENV_INVALID.title': 'The variable data is not valid',
  'err.ENV_INVALID.desc': '{message}',
  'err.ENV_PROFILE_NOT_FOUND.title': 'No longer exists',
  'err.ENV_PROFILE_NOT_FOUND.desc':
    'This profile or variable was deleted. Refresh the list to see the latest state.',
  'err.ENV_VARIABLE_NOT_FOUND.title': 'No longer exists',
  'err.ENV_VARIABLE_NOT_FOUND.desc':
    'This profile or variable was deleted. Refresh the list to see the latest state.',
};
