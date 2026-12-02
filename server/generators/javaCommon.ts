import { GeneratedFile, SecurityMode } from '../../shared/types.js';

export function generateJavaSecureDataHelper(securityMode: SecurityMode): GeneratedFile {
  const content = `package utils;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;

public class SecureDataHelper {
    private static JsonNode rootNode;

    private static synchronized JsonNode loadData() {
        if (rootNode != null) return rootNode;
        try {
            ObjectMapper mapper = new ObjectMapper();
            rootNode = mapper.readTree(new File("src/test/resources/testdata/testdata.json"));
            return rootNode;
        } catch (Exception e) {
            throw new RuntimeException("Failed to load testdata.json", e);
        }
    }

    public static String resolveScenarioKey(String scenarioName, String key, String fallbackLiteral) {
        JsonNode scenarios = loadData().path("scenarios");
        JsonNode scenarioNode = scenarios.path(scenarioName);
        if (!scenarioNode.isMissingNode() && scenarioNode.has(key)) {
            return resolve(scenarioNode.get(key).asText());
        }
        return resolve(fallbackLiteral);
    }

    public static String resolve(String rawValue) {
        if (rawValue == null) return "";
        if (rawValue.startsWith("ENC(") && rawValue.endsWith(")")) {
            return decryptAesGcm(rawValue.substring(4, rawValue.length() - 1));
        }
        if (rawValue.startsWith("\${") && rawValue.endsWith("}")) {
            String envName = rawValue.substring(2, rawValue.length() - 1);
            String val = System.getenv(envName);
            return val != null ? val : "";
        }
        if (rawValue.startsWith("VAULT://")) {
            String envKey = rawValue.replace("VAULT://", "").toUpperCase();
            String val = System.getenv(envKey);
            return val != null ? val : "";
        }
        return rawValue;
    }

    private static String decryptAesGcm(String payload) {
        try {
            String secret = System.getenv("TEST_DATA_SECRET");
            if (secret == null || secret.isEmpty()) {
                throw new IllegalStateException("TEST_DATA_SECRET environment variable is required to decrypt ENC(...) test data.");
            }
            String[] parts = payload.split(":");
            if (parts.length != 3) {
                throw new IllegalArgumentException("Invalid ENC(...) payload format");
            }
            byte[] iv = Base64.getDecoder().decode(parts[0]);
            byte[] tag = Base64.getDecoder().decode(parts[1]);
            byte[] cipherBytes = Base64.getDecoder().decode(parts[2]);

            byte[] combined = new byte[cipherBytes.length + tag.length];
            System.arraycopy(cipherBytes, 0, combined, 0, cipherBytes.length);
            System.arraycopy(tag, 0, combined, cipherBytes.length, tag.length);

            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            byte[] keyBytes = sha.digest(secret.getBytes(StandardCharsets.UTF_8));
            SecretKeySpec keySpec = new SecretKeySpec(keyBytes, "AES");

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, keySpec, new GCMParameterSpec(128, iv));
            byte[] decrypted = cipher.doFinal(combined);
            return new String(decrypted, StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new RuntimeException("AES-GCM decryption failed for test data", e);
        }
    }

    public static String getSecurityMode() {
        return "${securityMode}";
    }
}
`;
  return {
    path: 'src/main/java/utils/SecureDataHelper.java',
    content,
    language: 'java',
    category: 'utility',
  };
}

export function generateJavaTestRunner(featureSlug: string): GeneratedFile {
  return {
    path: 'src/test/java/runners/TestRunner.java',
    content: `package runners;

import io.cucumber.junit.Cucumber;
import io.cucumber.junit.CucumberOptions;
import org.junit.runner.RunWith;

@RunWith(Cucumber.class)
@CucumberOptions(
    features = "src/test/resources/features/${featureSlug}.feature",
    glue = {"steps", "hooks"},
    plugin = {"pretty", "html:target/cucumber-reports.html"},
    monochrome = true
)
public class TestRunner {
}
`,
    language: 'java',
    category: 'runner',
  };
}

export function generateJavaReadme(title: string, securityMode: SecurityMode): GeneratedFile {
  return {
    path: 'README.md',
    content: `# ${title} BDD Automation Framework (Maven + Cucumber)

Generated with **Page Object Model (POM)**, **Verified XPaths**, and **Secured TestData (${securityMode})**.

## Run Tests
\`\`\`bash
mvn test
\`\`\`
Set \`TEST_DATA_SECRET\` in your environment when using \`aes-encrypted\` mode.
`,
    language: 'markdown',
    category: 'config',
  };
}
