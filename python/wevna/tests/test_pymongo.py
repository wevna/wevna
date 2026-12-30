"""PyMongo capture.

There is no in-memory server behind PyMongo's real client, so these tests build
PyMongo's own event objects and hand them to the listener the way the driver
does. The last class runs against a real server when WEVNA_TEST_MONGODB_URI is
set, and is skipped otherwise.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from datetime import timedelta
from typing import Any

import pytest
from pymongo import AsyncMongoClient, InsertOne, MongoClient
from pymongo.errors import ClientBulkWriteException, DuplicateKeyError, OperationFailure
from pymongo.monitoring import CommandFailedEvent, CommandStartedEvent, CommandSucceededEvent

from wevna import correlation
from wevna.protocol import Envelope
from wevna.pymongo import WevnaCommandListener
from wevna.runtime import Runtime

ADDRESS = ("localhost", 27017)
URI = os.environ.get("WEVNA_TEST_MONGODB_URI")


def collect(runtime: Runtime) -> list[Envelope]:
    seen: list[Envelope] = []
    runtime.subscribe(seen.append)
    return seen


def correlation_of(event: Envelope) -> str | None:
    return event.payload.correlation.id if event.payload.correlation else None


@pytest.fixture
def runtime() -> Runtime:
    instance = Runtime()
    instance.start_session()
    return instance


def start(
    listener: WevnaCommandListener,
    command: dict[str, Any],
    request_id: int = 1,
    address: tuple[str, int] = ADDRESS,
) -> str:
    name = next(iter(command))
    listener.started(CommandStartedEvent(command, "shop", request_id, address, None))
    return name


def succeed(
    listener: WevnaCommandListener,
    name: str,
    reply: Mapping[str, Any] | None = None,
    request_id: int = 1,
    address: tuple[str, int] = ADDRESS,
) -> None:
    listener.succeeded(
        CommandSucceededEvent(
            timedelta(milliseconds=12.5),
            dict(reply or {"ok": 1}),
            name,
            request_id,
            address,
            None,
            database_name="shop",
        )
    )


def fail(listener: WevnaCommandListener, name: str, failure: dict[str, Any]) -> None:
    listener.failed(
        CommandFailedEvent(
            timedelta(milliseconds=3), failure, name, 1, ADDRESS, None, database_name="shop"
        )
    )


class TestWhatIsRecorded:
    def test_publishes_one_event_per_command(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        succeed(listener, start(listener, {"find": "users", "filter": {"email": "ada@x.io"}}))

        assert [e.payload.kind for e in seen] == ["mongodb.command"]
        assert seen[0].payload.attributes == {
            "operation": "find",
            "target": "users",
            "database": "shop",
            "durationMs": 12.5,
        }

    def test_never_records_filters_documents_or_results(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        name = start(listener, {"insert": "users", "documents": [{"token": "s3cret"}]})
        succeed(listener, name, {"ok": 1, "cursor": {"firstBatch": [{"token": "s3cret"}]}})

        assert len(seen) == 1
        assert "s3cret" not in repr(seen[0])

    def test_names_the_collection_a_cursor_continues_reading(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        succeed(listener, start(listener, {"getMore": 123, "collection": "orders"}))

        assert seen[0].payload.attributes["target"] == "orders"

    def test_leaves_out_the_collection_when_there_is_none(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        succeed(listener, start(listener, {"listDatabases": 1}))

        assert "target" not in seen[0].payload.attributes

    def test_attaches_the_request_that_issued_the_command(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        with correlation.start("request-1"):
            succeed(listener, start(listener, {"find": "users"}))

        assert correlation_of(seen[0]) == "request-1"

    def test_keeps_two_clients_apart_when_their_request_ids_collide(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)
        other = ("replica", 27017)

        start(listener, {"find": "users"})
        start(listener, {"find": "orders"}, address=other)
        succeed(listener, "find")
        succeed(listener, "find", address=other)

        assert [e.payload.attributes["target"] for e in seen] == ["users", "orders"]


class TestCancelledCommands:
    def test_commands_that_never_finish_do_not_pile_up(
        self, runtime: Runtime, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("wevna.pymongo._MAX_RUNNING", 3)
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        for request_id in range(10):
            start(listener, {"find": "users"}, request_id=request_id)

        assert len(listener._targets) == 3
        succeed(listener, "find", request_id=9)
        assert len(seen) == 1


class TestWhatIsLeftOut:
    @pytest.mark.parametrize("name", ["hello", "ping", "endSessions"])
    def test_skips_the_drivers_own_housekeeping(self, runtime: Runtime, name: str) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        succeed(listener, start(listener, {name: 1}))

        assert seen == []

    def test_skips_commands_the_application_asked_to_ignore(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime, ignore_commands=["count"])
        seen = collect(runtime)

        succeed(listener, start(listener, {"count": "users"}))

        assert seen == []


class TestFailures:
    def test_records_a_failed_command_by_name_and_not_by_message(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        name = start(listener, {"find": "users"})
        fail(listener, name, {"ok": 0, "codeName": "BadValue", "errmsg": "unknown: s3cret"})

        assert seen[0].payload.attributes["error"] == "BadValue"
        assert "s3cret" not in repr(seen[0])

    def test_records_a_lost_connection(self, runtime: Runtime) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        fail(listener, start(listener, {"find": "users"}), {"errtype": "AutoReconnect"})

        assert seen[0].payload.attributes["error"] == "AutoReconnect"

    @pytest.mark.parametrize(
        ("reply", "expected"),
        [
            ({"writeErrors": [{"code": 11000, "errmsg": "dup: s3cret"}]}, "DuplicateKey"),
            ({"writeErrors": [{"code": 2}]}, "WriteError 2"),
            (
                {
                    "nErrors": 1,
                    "cursor": {"firstBatch": [{"ok": 1.0}, {"ok": 0.0, "code": 11000}]},
                },
                "DuplicateKey",
            ),
            ({"nErrors": 1}, "WriteError"),
            ({"writeConcernError": {"codeName": "WriteConcernFailed"}}, "WriteConcernFailed"),
        ],
    )
    def test_a_rejected_write_is_not_a_success(
        self, runtime: Runtime, reply: dict[str, Any], expected: str
    ) -> None:
        listener = WevnaCommandListener(runtime=runtime)
        seen = collect(runtime)

        succeed(listener, start(listener, {"insert": "users"}), {"ok": 1, "n": 0, **reply})

        assert seen[0].payload.attributes["error"] == expected
        assert "s3cret" not in repr(seen[0])

    def test_a_failure_to_publish_stays_out_of_the_application(
        self, runtime: Runtime, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
    ) -> None:
        def broken(*_: object, **__: object) -> None:
            raise RuntimeError("bus is down")

        listener = WevnaCommandListener(runtime=runtime)
        monkeypatch.setattr(runtime, "publish", broken)

        with caplog.at_level(logging.ERROR):
            succeed(listener, start(listener, {"find": "users"}))

        assert "failed to publish" in caplog.text


@pytest.mark.skipif(URI is None, reason="WEVNA_TEST_MONGODB_URI is not set")
class TestAgainstARealServer:
    def test_sync_client(self, runtime: Runtime) -> None:
        seen = collect(runtime)
        client: MongoClient[dict[str, Any]] = MongoClient(
            URI, event_listeners=[WevnaCommandListener(runtime=runtime)]
        )
        users = client["wevna_test"]["users"]
        users.drop()
        with correlation.start("request-1"):
            users.insert_one({"_id": "s3cret"})
            with pytest.raises(DuplicateKeyError):
                users.insert_one({"_id": "s3cret"})
            with pytest.raises(OperationFailure):
                users.find_one({"$nope": 1})
        client.drop_database("wevna_test")
        client.close()

        inside = [e for e in seen if correlation_of(e) == "request-1"]
        assert [
            (e.payload.attributes["operation"], e.payload.attributes.get("error")) for e in inside
        ] == [("insert", None), ("insert", "DuplicateKey"), ("find", "BadValue")]
        assert "s3cret" not in repr(seen)

    def test_client_bulk_write(self, runtime: Runtime) -> None:
        # Needs MongoDB 8.
        seen = collect(runtime)
        client: MongoClient[dict[str, Any]] = MongoClient(
            URI, event_listeners=[WevnaCommandListener(runtime=runtime)]
        )
        if client.server_info()["versionArray"][0] < 8:
            pytest.skip("MongoClient.bulk_write needs MongoDB 8")
        write = InsertOne({"_id": "s3cret"}, namespace="wevna_test.bulk")
        with pytest.raises(ClientBulkWriteException):
            client.bulk_write([write, write])
        client.drop_database("wevna_test")
        client.close()

        bulk = [e for e in seen if e.payload.attributes["operation"] == "bulkWrite"]
        assert [e.payload.attributes.get("error") for e in bulk] == ["DuplicateKey"]
        assert "s3cret" not in repr(seen)

    async def test_async_client(self, runtime: Runtime) -> None:
        seen = collect(runtime)
        client: AsyncMongoClient[dict[str, Any]] = AsyncMongoClient(
            URI, event_listeners=[WevnaCommandListener(runtime=runtime)]
        )
        with correlation.start("request-1"):
            await client["wevna_test"]["users"].find_one({"_id": "nobody"})
        await client.close()

        assert [(e.payload.attributes["target"], correlation_of(e)) for e in seen] == [
            ("users", "request-1")
        ]
