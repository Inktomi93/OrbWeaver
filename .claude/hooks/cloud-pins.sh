# The tool versions a cloud session installs; sourced by remote-setup.sh and codegraph-mcp.sh. They match the owner's
# machine, so a cloud session searches with the same tools the skills and agents were written against.
# shellcheck shell=bash disable=SC2034
AST_GREP_PACKAGE="@ast-grep/cli@0.51.3"
CODEGRAPH_PACKAGE="@colbymchenry/codegraph@1.6.7"
