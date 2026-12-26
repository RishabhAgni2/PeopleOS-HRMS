class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function asyncHandler(handler) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const statusCode = error.statusCode || error.status || 500;
  const message = statusCode === 500 ? 'An unexpected error occurred.' : error.message;

  if (statusCode === 500) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'request_error',
      requestId: req.requestId || null,
      statusCode,
      errorName: error.name || 'Error',
      errorCode: error.code || null,
    }));
  }

  res.status(statusCode).json({
    message,
    ...(req.requestId ? { requestId: req.requestId } : {}),
  });
}

module.exports = { AppError, asyncHandler, errorHandler };
