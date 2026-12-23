#!/usr/bin/env bash
set -euo pipefail

jq -er '"node=" + (.config.node_version | select(test("^[0-9]+([.][0-9]+){2}$")))' package.json
