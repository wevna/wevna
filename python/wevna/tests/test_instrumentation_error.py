"""What a failure is allowed to say about itself in an event."""

from __future__ import annotations

from redis.exceptions import ResponseError

from wevna.instrumentation_error import describe_error


def test_drops_the_arguments_redis_quotes_for_an_unknown_command() -> None:
    error = ResponseError(
        "unknown command 'SETT', with args beginning with: 'session:abc' 'line one\nsecret' "
    )

    assert describe_error(error) == {"error": "unknown command 'SETT'"}


def test_keeps_other_messages_whole() -> None:
    message = "WRONGTYPE Operation against a key holding the wrong kind of value"

    assert describe_error(ResponseError(message)) == {"error": message}
