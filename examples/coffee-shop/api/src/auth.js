const jwt = require('jsonwebtoken');

/** Lets a request through only when it carries a valid sign-in token. */
function requireUser(req, res, next) {
  try {
    req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), process.env.JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Sign in first' });
  }
}

module.exports = { requireUser };
