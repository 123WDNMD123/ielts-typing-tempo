# Vendored tools

- `esprima/` — esprima 4.0.1 (BSD 2-Clause), pure-Python JavaScript parser.
  Used only by `tools/jscheck.py` for offline ES Module syntax checks; it is
  never shipped to the browser or imported by the server at runtime.

The source was downloaded from PyPI (`esprima-4.0.1.tar.gz`) and kept here so
the device-side QA environment does not need network access or Node.js.
