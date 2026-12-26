import os
import unittest

from fastapi.testclient import TestClient

from app.main import app


class AccessTest(unittest.TestCase):
    def setUp(self):
        self.old = {name: os.environ.pop(name, None) for name in ("ML_SERVICE_KEY", "GROQ_API_KEY")}
        self.client = TestClient(app)

    def tearDown(self):
        for name, value in self.old.items():
            os.environ.pop(name, None)
            if value is not None:
                os.environ[name] = value

    def send(self, headers=None, size=10):
        return self.client.post("/api/v1/classify/category", files={"image": ("a.jpg", b"x" * size, "image/jpeg")}, headers=headers or {})

    def test_only_callers_with_the_key_get_in(self):
        os.environ["ML_SERVICE_KEY"] = "a-long-shared-key"
        self.assertEqual(self.send().status_code, 401)
        self.assertEqual(self.send({"x-civique-key": "wrong"}).status_code, 401)
        self.assertEqual(self.send({"x-civique-key": "a-long-shared-key"}).status_code, 200)
        self.assertEqual(self.client.get("/health").status_code, 200)

    def test_open_without_a_key_and_closed_to_huge_bodies(self):
        self.assertEqual(self.send().status_code, 200)
        self.assertEqual(self.send(size=13 * 1024 * 1024).status_code, 413)


if __name__ == "__main__":
    unittest.main()
