"""Consulta os eventos estruturados do ChatWeb no Portainer, sem salvar credenciais."""

import argparse
import getpass
import json
import urllib.parse
import urllib.request


BASE = "https://portainer2.zibb.com.br/api"
ENDPOINT = 1


def request(path, token=None, payload=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    body = json.dumps(payload).encode() if payload is not None else None
    with urllib.request.urlopen(urllib.request.Request(BASE + path, data=body, headers=headers), timeout=30) as response:
        return response.read()


def docker_log_lines(data):
    pos = 0
    while pos + 8 <= len(data):
        size = int.from_bytes(data[pos + 4:pos + 8], "big")
        if data[pos] not in (1, 2) or size > len(data) - pos - 8:
            break
        yield from data[pos + 8:pos + 8 + size].decode("utf-8", errors="replace").splitlines()
        pos += 8 + size
    if pos < len(data):
        yield from data[pos:].decode("utf-8", errors="replace").splitlines()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--request-id", help="Mostra somente a requisição indicada no ChatWeb")
    parser.add_argument("--tail", type=int, default=200)
    args = parser.parse_args()
    if not 1 <= args.tail <= 5000:
        parser.error("--tail deve estar entre 1 e 5000")

    username = input("Usuário Portainer: ")
    password = getpass.getpass("Senha Portainer: ")
    token = json.loads(request("/auth", payload={"Username": username, "Password": password}))["jwt"]
    del password

    containers = json.loads(request(f"/endpoints/{ENDPOINT}/docker/containers/json", token))
    matches = [item for item in containers if any(name.startswith("/chatweb_chatweb.") for name in item.get("Names", []))]
    if not matches:
        raise SystemExit("Contêiner chatweb_chatweb não encontrado no endpoint")
    container = max(matches, key=lambda item: item.get("Created", 0))
    params = urllib.parse.urlencode({"stdout": 1, "stderr": 1, "tail": args.tail, "timestamps": 1})
    raw = request(f"/endpoints/{ENDPOINT}/docker/containers/{container['Id']}/logs?{params}", token)
    count = 0
    for line in docker_log_lines(raw):
        event_start = line.find('{"event":"chatweb_api"')
        if event_start < 0:
            continue
        try:
            event = json.loads(line[event_start:])
        except json.JSONDecodeError:
            continue
        if args.request_id and event.get("request_id") != args.request_id:
            continue
        print(json.dumps(event, ensure_ascii=False))
        count += 1
    print(f"{count} evento(s) encontrado(s)")


if __name__ == "__main__":
    main()
