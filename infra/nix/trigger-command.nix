{
  lib,
  writeShellApplication,
  systemd,
  trigger,
}:
writeShellApplication {
  name = trigger.name;
  runtimeInputs = [ systemd ];
  text = ''
    usage() {
      echo "usage: ${trigger.name} <repository> <${lib.replaceStrings [ " " ] [ "-" ] trigger.subject}>" >&2
      exit 2
    }
    if [ "$#" -ne 2 ]; then
      usage
    fi
    case "$1" in
      "" | *[!A-Za-z0-9_-]*) usage ;;
    esac
    case "$2" in
      "" | 0* | *[!0-9]*) usage ;;
    esac
    unit="${trigger.name}@$1:$2.service"
    echo "${trigger.name}: ${trigger.verb} $1#$2 as $unit; interrupting this command leaves it running, and journalctl -fu $unit follows it" >&2
    exec systemctl start "$unit"
  '';
  meta.description = "The box's ${trigger.name} command: starts one ${trigger.noun} of a ${trigger.subject} of a managed repository by starting its ${trigger.name}@ unit and waiting for the workload to end.";
}
