import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("serve", Path(__file__).parents[1] / "scripts/serve.py")
serve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(serve)


class Ranges(unittest.TestCase):
    def test_normal_open_and_suffix_ranges(self):
        self.assertIsNone(serve.byte_range(None, 100))
        for header, expected in [
            ("bytes=0-9", (0, 9)), ("bytes=90-", (90, 99)),
            ("bytes=-10", (90, 99)), ("bytes=0-999", (0, 99)),
            ("bytes=-999", (0, 99)),
        ]:
            self.assertEqual(serve.byte_range(header, 100), expected)

    def test_invalid_ranges(self):
        for header in ["bytes=100-", "bytes=-0", "bytes=-", "bytes=10-2", "bytes=1-2,4-5", "bad"]:
            with self.assertRaises(ValueError):
                serve.byte_range(header, 100)
        with self.assertRaises(ValueError):
            serve.byte_range("bytes=0-", 0)

    def test_open_streams_release_connections_after_one_megabyte(self):
        self.assertEqual(serve.byte_range("bytes=0-", 10_000_000), (0, 1048575))
        self.assertEqual(serve.byte_range("bytes=1048576-", 10_000_000), (1048576, 2097151))
        self.assertEqual(serve.byte_range("bytes=9999999-", 10_000_000), (9999999, 9999999))
        self.assertEqual(serve.byte_range("bytes=0-2097151", 10_000_000), (0, 2097151))

    def test_client_disconnect_is_not_a_server_failure(self):
        handler = object.__new__(serve.Handler)
        for error in [BrokenPipeError, ConnectionResetError]:
            with patch.object(serve.SimpleHTTPRequestHandler, "handle", side_effect=error):
                handler.handle()
        with patch.object(serve.SimpleHTTPRequestHandler, "handle", side_effect=OSError):
            with self.assertRaises(OSError):
                handler.handle()


if __name__ == "__main__":
    unittest.main()
