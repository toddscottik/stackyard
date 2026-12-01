#!/bin/zsh -f
set -eu
if (( EUID == 0 || EUID != UID )); then
  print -u2 'Run Stackyard terminals without administrator privileges.'
  exit 1
fi
launcher_dir=${0:A:h}
exec 3<"$launcher_dir/environment"
IFS= read -r -d '' directory <&3
while IFS= read -r -d '' key <&3 && [[ -n "$key" ]]; do
  unset -- "$key"
done
while IFS= read -r -d '' key <&3 && IFS= read -r -d '' value <&3; do
  export -- "$key=$value"
done
exec 3<&-
/bin/rm -- "$launcher_dir/start.command" "$launcher_dir/environment"
/bin/rmdir -- "$launcher_dir"
builtin cd -q -- "$directory"
if [[ -n ${STACKYARD_RUNTIME:-} ]]; then
  print -r -- "Stackyard · $STACKYARD_SCOPE · $STACKYARD_RUNTIME"
fi
exec /bin/zsh -f -i
