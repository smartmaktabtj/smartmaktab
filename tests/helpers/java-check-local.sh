#!/usr/bin/env bash
# The local half of the Java check, for a machine without a JDK.
#
# CI (`.github/workflows/ci-verify.yml`) compiles and RUNS all of this with the real JDK. In this
# sandbox there is no javac and the downloadable runtime cannot compile, so anything claimed here
# has to be something that can actually be checked:
#
#   1. every Java file of the application and of the tests is parsed with a real Java parser
#      (`java-parser`, run from a scratch directory; it is not a dependency of the project);
#   2. the transfer class is exercised for everything that does not need AES: the code alphabet,
#      the account and file checks, the queue's names and its limits.
#
# It prints what it checked and what it did NOT check. A green run here is not "the Java works";
# it is "the Java is syntactically valid and the rules that can be checked without a device hold".
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SCRATCH="${SM_JAVA_SCRATCH:-/tmp/sm-java-parser}"

if ! command -v node >/dev/null; then echo "node is required" >&2; exit 2; fi
if [ ! -d "$SCRATCH/node_modules/java-parser" ]; then
  mkdir -p "$SCRATCH"
  ( cd "$SCRATCH" && npm init -y >/dev/null 2>&1 && npm install --no-audit --no-fund java-parser >/dev/null 2>&1 ) || {
    echo "java-parser is not available; run: (cd $SCRATCH && npm i java-parser)" >&2
    exit 2
  }
fi

FILES=$(find "$ROOT/native/android/app/src/main/java" "$ROOT/tests/java" -name '*.java' | sort)
BAD=0
for file in $FILES; do
  if ! ( cd "$SCRATCH" && node -e "
    const { parse } = require('java-parser');
    const { readFileSync } = require('node:fs');
    try { parse(readFileSync(process.argv[1], 'utf8')); }
    catch (error) { console.error(String(error.message).slice(0, 300)); process.exit(1); }
  " "$file" ); then
    echo "PARSE FAILED: ${file#$ROOT/}" >&2
    BAD=$((BAD + 1))
  fi
done
if [ "$BAD" -ne 0 ]; then echo "$BAD file(s) did not parse" >&2; exit 1; fi
echo "parsed $(echo "$FILES" | wc -l | tr -d ' ') Java files"

# The rules that need no crypto and no device.
node "$ROOT/tests/helpers/java-rules-check.mjs"
status=$?
echo
echo "NOT checked here (CI checks it with the real JDK and a real Android build):"
echo "  - AES-256-GCM decryption of a real transfer file, and PBKDF2 with 210 000 iterations;"
echo "  - SQLite writes through SmartMaktabDb on a device;"
echo "  - the Android build itself (gradle :app:compileReleaseJavaWithJavac, in CI)."
exit $status
