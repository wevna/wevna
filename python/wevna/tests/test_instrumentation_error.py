"""What a failure is allowed to say about itself in an event."""

from __future__ import annotations

from redis.exceptions import ResponseError

from wevna.instrumentation_error import describe_error, describe_message, describe_traceback


def test_drops_the_arguments_redis_quotes_for_an_unknown_command() -> None:
    error = ResponseError(
        "unknown command 'SETT', with args beginning with: 'session:abc' 'line one\nsecret' "
    )

    assert describe_error(error) == {"error": "unknown command 'SETT'"}


def test_keeps_other_messages_whole() -> None:
    message = "WRONGTYPE Operation against a key holding the wrong kind of value"

    assert describe_error(ResponseError(message)) == {"error": message}


def test_drops_them_from_a_traceback_even_when_the_error_was_wrapped() -> None:
    try:
        try:
            raise ResponseError("unknown command 'SETT', with args beginning with: 's3cret' ")
        except ResponseError as original:
            raise RuntimeError("could not save the session") from original
    except RuntimeError as error:
        text = describe_traceback(error)
        assert describe_message(error) == "could not save the session"

    assert "s3cret" not in text
    assert "unknown command 'SETT'" in text
    assert "RuntimeError: could not save the session" in text
