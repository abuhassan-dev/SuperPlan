// Turn a Python module path into a project file or a PyPI package.

export const STDLIB = new Set(('__future__ abc aifc argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii bisect builtins bz2 '
  + 'calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg '
  + 'cProfile crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler '
  + 'fcntl filecmp fileinput fnmatch fractions ftplib functools gc getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib '
  + 'imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math '
  + 'mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib numbers operator optparse os ossaudiodev pathlib pdb pickle '
  + 'pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc queue quopri random re '
  + 'readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket '
  + 'socketserver spwd sqlite3 ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile '
  + 'telnetlib tempfile termios textwrap threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle types typing '
  + 'typing_extensions unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp '
  + 'zipfile zipimport zlib zoneinfo _thread ntpath genericpath sre_compile sre_parse').split(' '));

const cache = new WeakMap();

function dirOf(p) { return p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''; }

function modFile(ctx, base, rel) {
  const p = [base, rel].filter(Boolean).join('/');
  if (!p) return ctx.has('__init__.py') ? '__init__.py' : null;
  return ctx.firstExisting([p + '.py', p + '/__init__.py', p + '.pyi', p + '/__init__.pyi']);
}

/** Folders Python would search for an absolute import made from `fromPath`. */
function roots(ctx, fromPath) {
  let c = cache.get(ctx);
  if (!c) { c = new Map(); cache.set(ctx, c); }
  const dir = dirOf(fromPath);
  if (c.has(dir)) return c.get(dir);
  const out = [];
  const add = (r) => { if (r != null && !out.includes(r)) out.push(r); };
  // the folder above the file's top-level package
  let top = dir;
  while (top && ctx.has(top + '/__init__.py')) top = dirOf(top);
  add(top);
  add(dir);
  for (const marker of ['pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'manage.py', 'Pipfile']) {
    const m = ctx.nearest(fromPath, marker);
    if (m) { add(dirOf(m)); add([dirOf(m), 'src'].filter(Boolean).join('/')); }
  }
  add('');
  add('src');
  c.set(dir, out);
  return out;
}

const localCache = new WeakMap();
function localNames(ctx) {
  let s = localCache.get(ctx);
  if (s) return s;
  s = new Set();
  for (const p of ctx.paths) {
    const m = /(?:^|\/)([A-Za-z_]\w*)\/__init__\.py$/.exec(p);
    if (m) s.add(m[1]);
  }
  localCache.set(ctx, s);
  return s;
}

export function resolvePy(spec, fromPath, ctx) {
  if (typeof spec !== 'string' || !spec) return null;
  const dots = /^\.*/.exec(spec)[0].length;
  if (dots) {
    let base = dirOf(fromPath);
    for (let k = 1; k < dots; k++) { if (!base) return null; base = dirOf(base); }
    const rest = spec.slice(dots).replace(/\./g, '/');
    const f = modFile(ctx, base, rest);
    return f ? { file: f } : null;
  }
  const rel = spec.replace(/\./g, '/');
  for (const r of roots(ctx, fromPath)) {
    const f = modFile(ctx, r, rel);
    if (f) return { file: f };
  }
  const topName = spec.split('.')[0];
  if (STDLIB.has(topName)) return null;
  if (localNames(ctx).has(topName)) return null;                 // a project module we could not place
  return { pkg: 'pypi:' + topName.toLowerCase() };
}
