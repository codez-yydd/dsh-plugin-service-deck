export class ServiceDeckError extends Error {
  constructor(code, message, options = {}) {
    super(message)
    this.name = 'ServiceDeckError'
    this.code = code
    this.status = options.status ?? 400
    this.details = options.details
  }
}

export function validationError(message, details) {
  return new ServiceDeckError('VALIDATION_ERROR', message, { status: 400, details })
}

export function errorResponse(error) {
  if (error instanceof ServiceDeckError) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
      ? error.status
      : 400
    return {
      status,
      body: {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      },
    }
  }
  return {
    status: 500,
    body: {
      ok: false,
      error: { code: 'INTERNAL', message: 'Unexpected Service Deck host error.' },
    },
  }
}
