import { getMessage } from '../../shared/i18n';
import type { MessageResponse, RuntimeMessage, RuntimeMessageType } from '../../shared/messaging';

function isTypedMessageResponse<T extends RuntimeMessageType>(
  value: unknown,
): value is MessageResponse<T> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) {
    return 'data' in candidate;
  }
  if (candidate.ok === false) {
    return typeof candidate.error === 'string';
  }
  return false;
}

export async function sendRuntimeMessage<T extends RuntimeMessageType>(
  message: Extract<RuntimeMessage, { type: T }>,
): Promise<MessageResponse<T>> {
  try {
    const response: unknown = await browser.runtime.sendMessage(message);
    if (isTypedMessageResponse<T>(response)) {
      return response;
    }
    return {
      ok: false,
      error: getMessage('errorInvalidBackgroundResponse'),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : getMessage('errorRuntimeMessageFailed'),
    };
  }
}
