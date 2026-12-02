import { SecurityMode, TargetTool } from '../../shared/types';

export const TARGET_OPTIONS: Array<{
  id: TargetTool;
  label: string;
  desc: string;
}> = [
  { id: 'playwright-ts', label: 'Playwright + TypeScript', desc: 'Modern, fast web BDD (Cucumber)' },
  { id: 'playwright-java', label: 'Playwright + Java', desc: 'Maven + Cucumber 7 + POM' },
  { id: 'playwright-python', label: 'Playwright + Python', desc: 'Python Behave + POM' },
  { id: 'selenium-java', label: 'Selenium + Java', desc: 'Enterprise Cucumber + Selenium 4' },
  { id: 'selenium-python', label: 'Selenium + Python', desc: 'Python Behave + WebDriver' },
  { id: 'selenium-ts', label: 'Selenium + TypeScript', desc: 'Node Cucumber + WebDriver' },
  { id: 'uft-vbscript', label: 'UFT + VBScript', desc: 'Hybrid Framework + Descriptive XPath' },
];

export const SECURITY_MODES: Array<{
  id: SecurityMode;
  label: string;
  desc: string;
}> = [
  {
    id: 'aes-encrypted',
    label: 'Encrypt Passwords (Recommended)',
    desc: 'Locks passwords with AES-256 encryption & auto-decrypts during test runs.',
  },
  {
    id: 'env-vars',
    label: 'Use .env Secret Variables',
    desc: 'Stores secrets in environment variables instead of test files.',
  },
  {
    id: 'plain-json',
    label: 'Standard TestData Files',
    desc: 'Saves test data cleanly in JSON & CSV files without encryption.',
  },
];

export const SAMPLE_APP_URL = 'https://portal.examplebank.local/login';

export const SAMPLE_HTML_SNAPSHOT = `<!doctype html>
<html>
  <head><title>ExampleBank Portal - Sign In</title></head>
  <body>
    <main role="main">
      <h1>Welcome to ExampleBank</h1>
      <form id="login-form">
        <label for="username">Username or Email</label>
        <input id="username" name="username" type="text" placeholder="Enter your username" data-testid="login-username" />

        <label for="password">Password</label>
        <input id="password" name="password" type="password" placeholder="Enter your password" data-testid="login-password" />

        <label for="accountType">Account Type</label>
        <select id="accountType" name="accountType" aria-label="Account Type">
          <option value="personal">Personal Banking</option>
          <option value="business">Business Banking</option>
        </select>

        <label>
          <input type="checkbox" id="rememberMe" name="rememberMe" /> Remember this device
        </label>

        <button type="submit" data-testid="login-submit">Sign In</button>
        <a href="/forgot-password">Forgot Password?</a>
      </form>
      <div role="alert" class="alert error-banner" data-testid="login-error">Invalid credentials provided.</div>
    </main>
  </body>
</html>`;

export const SAMPLE_FEATURE = `@smoke @authentication
Feature: User Portal Login
  As a registered customer
  I want to sign in securely to ExampleBank
  So that I can access my account dashboard

  Background:
    Given user navigates to the ExampleBank login page

  Scenario: Successful Login with Secured Credentials
    When user enters "alice.morgan@example.com" into username field
    And user enters "SuperSecret#2026" into password field
    And user selects "Personal Banking" from account type dropdown
    And user checks remember me checkbox
    And user clicks on Sign In button
    Then user should see the login error alert or dashboard

  Scenario Outline: Data-Driven Login Validation
    When user enters "<username>" into username field
    And user enters "<password>" into password field
    And user clicks on Sign In button
    Then error banner should contain "<expectedMessage>"

    Examples:
      | username          | password      | expectedMessage              |
      | locked@bank.com   | BadPass!99    | Invalid credentials provided |
      | unknown@bank.com  | TestPass#12   | Invalid credentials provided |
`;

export const SAMPLE_CONVERTER_CODE = `package pages;

import org.openqa.selenium.By;
import org.openqa.selenium.WebDriver;

public class CheckoutPage {
    private final WebDriver driver;
    private final By emailLocator = By.xpath("//input[@data-testid='checkout-email']");
    private final By cardPinLocator = By.xpath("//input[@name='cardPin' and @type='password']");
    private final By shippingSelectLocator = By.xpath("//select[@id='shippingMethod']");
    private final By placeOrderBtnLocator = By.xpath("//button[normalize-space(.)='Place Order']");
    private final By confirmationAlertLocator = By.xpath("//*[@role='alert']");

    public CheckoutPage(WebDriver driver) {
        this.driver = driver;
    }
}`;
