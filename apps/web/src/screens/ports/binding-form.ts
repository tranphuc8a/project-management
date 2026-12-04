import type {
  CreatePortBindingRequest,
  PortBindingDto,
  UpdatePortBindingRequest,
} from '@dwp/contracts';
import { translate } from '../../i18n';
import { isValidPort } from './port-model';

export type BindingFormValues = {
  projectId: string | null;
  /** Null = the binding covers the whole project. */
  actionId: string | null;
  port: number | null;
  label: string;
};

export type BindingFormErrors = Partial<Record<keyof BindingFormValues, string>>;

export const emptyBindingForm: BindingFormValues = {
  projectId: null,
  actionId: null,
  port: null,
  label: '',
};

export const BINDING_LABEL_MAX = 100;

export function formFromBinding(binding: PortBindingDto): BindingFormValues {
  return {
    projectId: binding.projectId,
    actionId: binding.actionId,
    port: binding.port,
    label: binding.label,
  };
}

export function validateBindingForm(
  values: BindingFormValues,
  editing: boolean,
): BindingFormErrors {
  const errors: BindingFormErrors = {};
  if (!editing && !values.projectId) errors.projectId = translate('pt.form.project');
  if (!isValidPort(values.port)) errors.port = translate('pt.form.port');
  if (values.label.trim().length > BINDING_LABEL_MAX) {
    errors.label = translate('pt.form.label', { max: BINDING_LABEL_MAX });
  }
  return errors;
}

/** Callers validate first; `projectId` and `port` are therefore set. */
export function toCreateBinding(values: BindingFormValues): CreatePortBindingRequest {
  const request: CreatePortBindingRequest = {
    projectId: values.projectId as string,
    port: values.port as number,
    actionId: values.actionId,
  };
  const label = values.label.trim();
  if (label) request.label = label;
  return request;
}

/** Only the changed fields (the server rejects an empty patch); null when nothing changed. */
export function toUpdateBinding(
  values: BindingFormValues,
  original: PortBindingDto,
): UpdatePortBindingRequest | null {
  const patch: UpdatePortBindingRequest = {};
  if (values.port !== null && values.port !== original.port) patch.port = values.port;
  if (values.label.trim() !== original.label) patch.label = values.label.trim();
  return Object.keys(patch).length > 0 ? patch : null;
}
