const { randomUUID } = require('node:crypto');

function requestContext(req, res, next) {
  const startedAt = process.hrtime.bigint();
  const requestId = randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  res.once('finish', () => {
    const statusCode = res.statusCode;
    const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
    const durationMs = Number((Number(process.hrtime.bigint() - startedAt) / 1_000_000).toFixed(2));
    const event = {
      level,
      event: 'http_request',
      requestId,
      method: req.method,
      route: req.route?.path || 'unmatched',
      statusCode,
      durationMs,
    };
    const writeLog = statusCode >= 500 ? console.error : statusCode >= 400 ? console.warn : console.log;
    writeLog(JSON.stringify(event));
  });

  next();
}

module.exports = { requestContext };
