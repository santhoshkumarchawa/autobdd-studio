import { GeneratedFile, SecurityMode } from '../../shared/types.js';

export function toSnakeCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toLowerCase()
    .replace(/^_+|_+$/g, '');
}

export function generatePythonSecureDataHelper(securityMode: SecurityMode): GeneratedFile {
  const content = `import base64
import hashlib
import json
import os
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class SecureDataHelper:
    _cache = None

    @classmethod
    def _load_data(cls):
        if cls._cache is not None:
            return cls._cache
        data_path = Path(__file__).resolve().parent.parent / "testdata" / "testdata.json"
        with open(data_path, "r", encoding="utf-8") as f:
            cls._cache = json.load(f)
        return cls._cache

    @classmethod
    def resolve_scenario_key(cls, scenario_name: str, key: str, fallback_literal: str = "") -> str:
        data = cls._load_data()
        bucket = data.get("scenarios", {}).get(scenario_name, {})
        if key in bucket:
            return cls.resolve(bucket[key])
        return cls.resolve(fallback_literal)

    @classmethod
    def resolve(cls, raw_value: str) -> str:
        if raw_value is None:
            return ""
        if raw_value.startswith("ENC(") and raw_value.endswith(")"):
            return cls._decrypt_aes_gcm(raw_value[4:-1])
        if raw_value.startswith("\${") and raw_value.endswith("}"):
            env_name = raw_value[2:-1]
            return os.environ.get(env_name, "")
        if raw_value.startswith("VAULT://"):
            env_name = raw_value.replace("VAULT://", "").upper()
            return os.environ.get(env_name, "")
        return raw_value

    @staticmethod
    def _decrypt_aes_gcm(payload: str) -> str:
        secret = os.environ.get("TEST_DATA_SECRET")
        if not secret:
            raise RuntimeError("TEST_DATA_SECRET environment variable is required to decrypt ENC(...) test data.")
        parts = payload.split(":")
        if len(parts) != 3:
            raise ValueError("Invalid ENC(...) payload format")
        iv = base64.b64decode(parts[0])
        tag = base64.b64decode(parts[1])
        cipher_bytes = base64.b64decode(parts[2])
        key = hashlib.sha256(secret.encode("utf-8")).digest()
        aesgcm = AESGCM(key)
        decrypted = aesgcm.decrypt(iv, cipher_bytes + tag, None)
        return decrypted.decode("utf-8")

    @staticmethod
    def security_mode() -> str:
        return "${securityMode}"
`;
  return {
    path: 'utils/secure_data_helper.py',
    content,
    language: 'python',
    category: 'utility',
  };
}

export function generatePythonReadme(title: string, securityMode: SecurityMode): GeneratedFile {
  return {
    path: 'README.md',
    content: `# ${title} BDD Automation Framework (Behave + POM)

Generated with **Page Object Model (POM)**, **Verified XPaths**, and **Secured TestData (${securityMode})**.

## Setup & Run
\`\`\`bash
pip install -r requirements.txt
behave
\`\`\`
`,
    language: 'markdown',
    category: 'config',
  };
}
