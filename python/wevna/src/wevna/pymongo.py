"""MongoDB capture for PyMongo.

The Python counterpart to ``@wevna/plugin-mongodb``, built on the same thing:
the driver's own command monitoring. Nothing is wrapped or patched, and every
command is seen whichever collection object issued it.

PyMongo only accepts listeners while a client is being created, which is why
this integration is a listener to pass in rather than an ``instrument()`` call.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Iterable, Mapping
from typing import Any

from pymongo import monitoring

from wevna.protocol import CapturedEvent, new_id, now_ms
from wevna.runtime import Runtime, default_runtime

_log = logging.getLogger("wevna.pymongo")

# Handshakes, heartbeats and session bookkeeping, which the application did not
# ask for. The same list as the Node plugin.
_IGNORED_COMMANDS = frozenset(
    {
        "hello",
        "isMaster",
        "ismaster",
        "ping",
        "saslStart",
        "saslContinue",
        "endSessions",
        "buildInfo",
        "getLastError",
        "killCursors",
    }
)

_MAX_RUNNING = 10_000
_UNKNOWN: Any = object()

# The server names a failed command's error but only numbers a failed write's.
_WRITE_ERROR_NAMES = {121: "DocumentValidationFailure", 11000: "DuplicateKey"}


class WevnaCommandListener(monitoring.CommandListener):
    """Publishes a ``mongodb.command`` event for every command a client runs.

    ::

        client = MongoClient(uri, event_listeners=[WevnaCommandListener()])

    Works with ``MongoClient`` and ``AsyncMongoClient``. One listener can be
    shared by several clients.

    What is recorded: the operation, its collection and database, how long it
    took, and the name of the error if it failed. What is never recorded: the
    filter, the documents, the reply, or an error's message. A duplicate key
    message, for one, quotes the duplicate value.
    """

    def __init__(self, runtime: Runtime | None = None, ignore_commands: Iterable[str] = ()) -> None:
        self._runtime = runtime
        self._ignored = _IGNORED_COMMANDS | frozenset(ignore_commands)
        # The collection is only named when a command starts, and the outcome is
        # only known when it ends. Request ids are only unique within a client,
        # so the connection is part of the key.
        #
        # A cancelled async command never ends: PyMongo reports neither outcome
        # for it. Those entries are dropped oldest first once there are far more
        # than could really be running, and such a command publishes no event.
        self._targets: dict[tuple[Any, int], str | None] = {}
        self._lock = threading.Lock()

    def started(self, event: monitoring.CommandStartedEvent) -> None:
        if event.command_name in self._ignored:
            return
        try:
            target = _target_of(event.command_name, event.command)
            with self._lock:
                self._targets[_key(event)] = target
                while len(self._targets) > _MAX_RUNNING:
                    del self._targets[next(iter(self._targets))]
        except Exception:
            _log.exception("failed to read a MongoDB command")

    def succeeded(self, event: monitoring.CommandSucceededEvent) -> None:
        self._publish(event, _write_failure(event.reply))

    def failed(self, event: monitoring.CommandFailedEvent) -> None:
        self._publish(event, _command_failure(event.failure))

    def _publish(
        self,
        event: monitoring.CommandSucceededEvent | monitoring.CommandFailedEvent,
        error: str | None,
    ) -> None:
        try:
            with self._lock:
                target = self._targets.pop(_key(event), _UNKNOWN)
            if target is _UNKNOWN:
                return
            attributes: dict[str, Any] = {
                "operation": event.command_name,
                "database": event.database_name,
                "durationMs": event.duration_micros / 1000,
            }
            if target is not None:
                attributes["target"] = target
            if error is not None:
                attributes["error"] = error
            active = self._runtime if self._runtime is not None else default_runtime()
            active.publish(
                CapturedEvent(
                    id=new_id(),
                    kind="mongodb.command",
                    occurred_at=now_ms(),
                    attributes=attributes,
                )
            )
        except Exception:
            _log.exception("failed to publish a mongodb.command event")


def _key(
    event: monitoring.CommandStartedEvent
    | monitoring.CommandSucceededEvent
    | monitoring.CommandFailedEvent,
) -> tuple[Any, int]:
    return (event.connection_id, event.request_id)


def _target_of(name: str, command: Mapping[str, Any]) -> str | None:
    """The collection a command names. Nothing else in the command is read."""
    # {"find": "users"} carries the collection. An admin command carries 1, and
    # getMore carries a cursor id and names the collection separately.
    for value in (command.get(name), command.get("collection")):
        if isinstance(value, str) and value:
            return value
    return None


def _command_failure(failure: Any) -> str:
    """A failed command's error, by name."""
    if isinstance(failure, Mapping):
        # codeName comes from the server. errtype is what PyMongo reports when
        # there was no answer at all, such as a lost connection.
        for field in ("codeName", "errtype"):
            name = failure.get(field)
            if isinstance(name, str) and name:
                return name
    return "CommandFailed"


def _write_failure(reply: Any) -> str | None:
    """The error in a reply that MongoDB marked as successful, if there is one.

    A rejected write is not a failed command. MongoDB answers ``ok: 1`` and
    lists what it rejected, so an insert that inserted nothing arrives here as
    a success.
    """
    if not isinstance(reply, Mapping):
        return None
    write_errors = reply.get("writeErrors")
    # MongoClient.bulk_write counts its errors and lists each write's outcome in
    # a cursor instead.
    if reply.get("nErrors"):
        cursor = reply.get("cursor")
        batch = cursor.get("firstBatch") if isinstance(cursor, Mapping) else None
        outcomes = batch if isinstance(batch, list) else []
        write_errors = [
            item for item in outcomes if isinstance(item, Mapping) and not item.get("ok")
        ] or [None]
    if isinstance(write_errors, list) and write_errors:
        first = write_errors[0]
        code = first.get("code") if isinstance(first, Mapping) else None
        if not isinstance(code, int):
            return "WriteError"
        return _WRITE_ERROR_NAMES.get(code, f"WriteError {code}")
    concern = reply.get("writeConcernError")
    if isinstance(concern, Mapping):
        name = concern.get("codeName")
        return name if isinstance(name, str) else "WriteConcernError"
    return None
