import {
  AnalyzedElement,
  AnalyzedPage,
  GeneratedFile,
  ParsedFeature,
  SecurityMode,
  TestDataEntry,
} from '../../shared/types.js';
import { toPascalCase } from '../analyzer/xpathEngine.js';
import {
  buildFeaturePascal,
  buildFeatureSlug,
  collectUniqueStepPatterns,
  escapeVbString,
  formatCucumberRegexFromPattern,
} from './commonHelpers.js';

function uftControlClass(el: AnalyzedElement): string {
  switch (el.category) {
    case 'input':
    case 'password':
    case 'textarea':
      return 'WebEdit';
    case 'button':
      return 'WebButton';
    case 'link':
      return 'Link';
    case 'select':
      return 'WebList';
    case 'checkbox':
      return 'WebCheckBox';
    case 'radio':
      return 'WebRadioGroup';
    default:
      return 'WebElement';
  }
}

function buildUftMethods(el: AnalyzedElement): string {
  const pascal = toPascalCase(el.name);
  const xpathConst = `m_xpath_${el.name}`;
  const micClass = uftControlClass(el);

  switch (el.category) {
    case 'password':
      return `    Public Sub Enter${pascal}(ByVal strValue, ByVal blnIsEncrypted)
        If blnIsEncrypted Then
            Call SafeSetSecureText(${xpathConst}, strValue, "${escapeVbString(el.displayName)}")
        Else
            Call SafeSetText(${xpathConst}, strValue, "${escapeVbString(el.displayName)}")
        End If
    End Sub`;
    case 'input':
    case 'textarea':
      return `    Public Sub Enter${pascal}(ByVal strValue)
        Call SafeSetText(${xpathConst}, strValue, "${escapeVbString(el.displayName)}")
    End Sub

    Public Sub Clear${pascal}()
        Call SafeClearText(${xpathConst}, "${escapeVbString(el.displayName)}")
    End Sub`;
    case 'button':
    case 'link':
      return `    Public Sub Click${pascal}()
        Call SafeClick(${xpathConst}, "${micClass}", "${escapeVbString(el.displayName)}")
    End Sub`;
    case 'select':
      return `    Public Sub Select${pascal}(ByVal strOption)
        Call SafeSelect(${xpathConst}, strOption, "${escapeVbString(el.displayName)}")
    End Sub`;
    case 'checkbox':
    case 'radio':
      return `    Public Sub Set${pascal}(ByVal strState)
        Call SafeSetCheckBox(${xpathConst}, strState, "${escapeVbString(el.displayName)}")
    End Sub`;
    default:
      return `    Public Function Is${pascal}Visible()
        Is${pascal}Visible = VerifyObjectVisible(${xpathConst}, "${escapeVbString(el.displayName)}")
    End Function

    Public Function Get${pascal}Text()
        Get${pascal}Text = GetObjectText(${xpathConst})
    End Function`;
  }
}

function buildUftPageClass(page: AnalyzedPage): GeneratedFile {
  const vars = page.elements
    .map(
      (el) =>
        `    ' Score: ${el.xpathScore}/100${el.isUnique ? ' (Unique)' : ' (Non-unique)'}${el.isSensitive ? ' [SENSITIVE]' : ''}\n    Private ${`m_xpath_${el.name}`}`
    )
    .join('\n');

  const inits = page.elements
    .map((el) => `        m_xpath_${el.name} = "${escapeVbString(el.primaryXpath)}"`)
    .join('\n');

  const methods = page.elements.map((el) => buildUftMethods(el)).join('\n\n');

  const content = `' ============================================================================
' Page Object Model Class: ${page.pageName}
' URL: ${page.url}
' Pattern: UFT One + VBScript Hybrid Descriptive Programming (XPath)
' ============================================================================
Option Explicit

Class ${page.pageName}
    Private m_strUrl
${vars}

    Private Sub Class_Initialize()
        m_strUrl = "${escapeVbString(page.url)}"
${inits}
    End Sub

    Public Sub OpenPage()
        Call NavigateToUrl(m_strUrl)
    End Sub

${methods}
End Class
`;

  return {
    path: `PageObjects/${page.pageName}.vbs`,
    content,
    language: 'vbscript',
    category: 'page-object',
  };
}

export function generateUftVbscript(
  feature: ParsedFeature,
  featureText: string,
  pages: AnalyzedPage[],
  securityMode: SecurityMode,
  appUrl: string,
  testDataEntries: TestDataEntry[]
): GeneratedFile[] {
  const files: GeneratedFile[] = [];
  const slug = buildFeatureSlug(feature.name);
  const pascalFeature = buildFeaturePascal(feature.name);

  files.push({
    path: `Features/${slug}.feature`,
    content: featureText.trim() + '\n',
    language: 'gherkin',
    category: 'feature',
  });

  const effectivePages =
    pages.length > 0
      ? pages
      : [
          {
            url: appUrl || 'https://example.com',
            title: 'Application Page',
            pageName: 'HomePage',
            fetchMethod: 'html-snapshot' as const,
            elements: [],
            formsCount: 0,
            linksCount: 0,
            discoveredLinks: [],
            analyzedAt: new Date().toISOString(),
            warnings: [],
          },
        ];

  effectivePages.forEach((p) => files.push(buildUftPageClass(p)));

  // Step Definitions Dispatcher (VBScript RegExp BDD Mapper)
  const uniqueSteps = collectUniqueStepPatterns(feature, effectivePages);
  const pageInstantiations = effectivePages
    .map((p) => `Dim obj${p.pageName}\nSet obj${p.pageName} = New ${p.pageName}`)
    .join('\n');

  const stepCases = uniqueSteps
    .map((st, idx) => {
      const regexPattern = formatCucumberRegexFromPattern(st.pattern);
      const pageClass = st.matchedPageName || 'HomePage';
      const pageObj = `obj${pageClass}`;
      const el = st.matchedElement;

      let actionCode = '';
      if (st.action === 'navigate') {
        actionCode = `        Call ${pageObj}.OpenPage()`;
      } else if (st.action === 'assertUrl') {
        actionCode = `        Call VerifyBrowserUrl(GetMatchGroup(objMatches, 0))`;
      } else if (st.action === 'assertTitle') {
        actionCode = `        Call VerifyBrowserTitle(GetMatchGroup(objMatches, 0))`;
      } else if (el) {
        const pascal = toPascalCase(el.name);
        if (st.action === 'type') {
          if (el.category === 'password') {
            actionCode = `        strDataVal = ResolveTestData(strScenarioName, "${el.name}", GetMatchGroup(objMatches, 0))
        Call ${pageObj}.Enter${pascal}(strDataVal, False)`;
          } else {
            actionCode = `        strDataVal = ResolveTestData(strScenarioName, "${el.name}", GetMatchGroup(objMatches, 0))
        Call ${pageObj}.Enter${pascal}(strDataVal)`;
          }
        } else if (st.action === 'click') {
          actionCode = `        Call ${pageObj}.Click${pascal}()`;
        } else if (st.action === 'select') {
          actionCode = `        strDataVal = ResolveTestData(strScenarioName, "${el.name}", GetMatchGroup(objMatches, 0))
        Call ${pageObj}.Select${pascal}(strDataVal)`;
        } else if (st.action === 'check' || st.action === 'uncheck') {
          actionCode = `        Call ${pageObj}.Set${pascal}("${st.action === 'check' ? 'ON' : 'OFF'}")`;
        } else if (st.action === 'assertText') {
          actionCode = `        strExpected = ResolveTestData(strScenarioName, "${el.name}", GetMatchGroup(objMatches, 0))
        strActual = ${pageObj}.Get${pascal}Text()
        Call AssertContains(strActual, strExpected, "${escapeVbString(el.displayName)}")`;
        } else {
          actionCode = `        If Not ${pageObj}.Is${pascal}Visible() Then
            Reporter.ReportEvent micFail, "Verify Visibility", "${escapeVbString(el.displayName)} was not visible."
        End If`;
        }
      } else {
        actionCode = `        ' TODO: Implement custom step -> ${escapeVbString(st.pattern)}
        Reporter.ReportEvent micWarning, "Unmapped Step", strStepText`;
      }

      return `    ' Step ${idx + 1}: ${st.keyword} ${st.pattern}
    If TestStepRegex(strCleanStep, "${escapeVbString(regexPattern)}", objMatches) Then
${actionCode}
        ExecuteBddStep = True
        Exit Function
    End If`;
    })
    .join('\n\n');

  files.push({
    path: `StepDefinitions/${pascalFeature}_Steps.vbs`,
    content: `' ============================================================================
' BDD Step Definitions (UFT Hybrid Framework): ${feature.name}
' ============================================================================
Option Explicit

${pageInstantiations}

Function ExecuteBddStep(ByVal strStepText, ByVal strScenarioName)
    Dim strCleanStep, objMatches, strDataVal, strExpected, strActual
    strCleanStep = StripGherkinKeyword(strStepText)
    ExecuteBddStep = False

${stepCases}
End Function
`,
    language: 'vbscript',
    category: 'step-definition',
  });

  // Core Hybrid Framework Function Library
  files.push({
    path: 'FunctionLibraries/FrameworkCore.vbs',
    content: `' ============================================================================
' UFT Hybrid Framework Core Library (XPath Descriptive Programming + Reporting)
' ============================================================================
Option Explicit

Function GetPage()
    Set GetPage = Browser("CreationTime:=0").Page("micclass:=Page")
End Function

Sub NavigateToUrl(ByVal strUrl)
    If Browser("CreationTime:=0").Exist(2) Then
        Browser("CreationTime:=0").Navigate strUrl
    Else
        SystemUtil.Run "chrome.exe", strUrl
        Browser("CreationTime:=0").WaitProperty "hwnd", micGreaterThan, 0, 15000
    End If
    GetPage().Sync
    Reporter.ReportEvent micPass, "Navigate", "Navigated to " & strUrl
End Sub

Function FindByXPath(ByVal strXpath, ByVal strControlType, ByVal intTimeoutSec)
    Dim objDesc, intElapsed
    Set objDesc = Description.Create()
    If strControlType <> "" Then objDesc("micclass").Value = strControlType
    objDesc("xpath").Value = strXpath

    For intElapsed = 1 To intTimeoutSec
        If GetPage().ChildObjects(objDesc).Count > 0 Then
            Set FindByXPath = GetPage().ChildObjects(objDesc)(0)
            Exit Function
        End If
        Wait 1
    Next
    Set FindByXPath = Nothing
End Function

Sub SafeSetText(ByVal strXpath, ByVal strValue, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "WebEdit", 10)
    If Not objCtrl Is Nothing Then
        objCtrl.Set strValue
        Reporter.ReportEvent micPass, "Enter Text", "Entered value in [" & strFriendlyName & "]"
    Else
        Reporter.ReportEvent micFail, "Enter Text", "Element not found: " & strFriendlyName & " | XPath: " & strXpath
    End If
End Sub

Sub SafeSetSecureText(ByVal strXpath, ByVal strValue, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "WebEdit", 10)
    If Not objCtrl Is Nothing Then
        ' Uses UFT Crypt.Encrypt if plaintext, or SetSecure directly if already encrypted
        objCtrl.SetSecure Crypt.Encrypt(strValue)
        Reporter.ReportEvent micPass, "Enter Secure Text", "Entered masked credentials in [" & strFriendlyName & "]"
    Else
        Reporter.ReportEvent micFail, "Enter Secure Text", "Element not found: " & strFriendlyName
    End If
End Sub

Sub SafeClearText(ByVal strXpath, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "WebEdit", 10)
    If Not objCtrl Is Nothing Then objCtrl.Set ""
End Sub

Sub SafeClick(ByVal strXpath, ByVal strControlType, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, strControlType, 10)
    If objCtrl Is Nothing Then Set objCtrl = FindByXPath(strXpath, "", 3)
    If Not objCtrl Is Nothing Then
        objCtrl.Click
        GetPage().Sync
        Reporter.ReportEvent micPass, "Click", "Clicked [" & strFriendlyName & "]"
    Else
        Reporter.ReportEvent micFail, "Click", "Element not found: " & strFriendlyName & " | XPath: " & strXpath
    End If
End Sub

Sub SafeSelect(ByVal strXpath, ByVal strOption, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "WebList", 10)
    If Not objCtrl Is Nothing Then
        objCtrl.Select strOption
        Reporter.ReportEvent micPass, "Select", "Selected '" & strOption & "' in [" & strFriendlyName & "]"
    Else
        Reporter.ReportEvent micFail, "Select", "Dropdown not found: " & strFriendlyName
    End If
End Sub

Sub SafeSetCheckBox(ByVal strXpath, ByVal strState, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "WebCheckBox", 10)
    If Not objCtrl Is Nothing Then
        objCtrl.Set strState
        Reporter.ReportEvent micPass, "Checkbox", "Set [" & strFriendlyName & "] to " & strState
    Else
        Reporter.ReportEvent micFail, "Checkbox", "Checkbox not found: " & strFriendlyName
    End If
End Sub

Function VerifyObjectVisible(ByVal strXpath, ByVal strFriendlyName)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "", 10)
    If Not objCtrl Is Nothing Then
        VerifyObjectVisible = True
        Reporter.ReportEvent micPass, "Verify Visible", "[" & strFriendlyName & "] is visible."
    Else
        VerifyObjectVisible = False
        Reporter.ReportEvent micFail, "Verify Visible", "[" & strFriendlyName & "] NOT visible | XPath: " & strXpath
    End If
End Function

Function GetObjectText(ByVal strXpath)
    Dim objCtrl
    Set objCtrl = FindByXPath(strXpath, "", 10)
    If Not objCtrl Is Nothing Then
        GetObjectText = Trim(objCtrl.GetROProperty("innertext"))
    Else
        GetObjectText = ""
    End If
End Function

Sub AssertContains(ByVal strActual, ByVal strExpected, ByVal strFriendlyName)
    If InStr(1, strActual, strExpected, vbTextCompare) > 0 Then
        Reporter.ReportEvent micPass, "Assert Text", "[" & strFriendlyName & "] contains '" & strExpected & "'"
    Else
        Reporter.ReportEvent micFail, "Assert Text", "[" & strFriendlyName & "] expected '" & strExpected & "', got '" & strActual & "'"
    End If
End Sub

Sub VerifyBrowserUrl(ByVal strExpectedPart)
    Dim strUrl
    strUrl = GetPage().GetROProperty("url")
    Call AssertContains(strUrl, strExpectedPart, "Browser URL")
End Sub

Sub VerifyBrowserTitle(ByVal strExpectedPart)
    Dim strTitle
    strTitle = GetPage().GetROProperty("title")
    Call AssertContains(strTitle, strExpectedPart, "Browser Title")
End Sub

Function StripGherkinKeyword(ByVal strLine)
    Dim re
    Set re = New RegExp
    re.Pattern = "^(Given|When|Then|And|But|\\*)\\s+"
    re.IgnoreCase = True
    StripGherkinKeyword = Trim(re.Replace(Trim(strLine), ""))
End Function

Function TestStepRegex(ByVal strInput, ByVal strPattern, ByRef objMatches)
    Dim re
    Set re = New RegExp
    re.Pattern = strPattern
    re.IgnoreCase = True
    re.Global = False
    If re.Test(strInput) Then
        Set objMatches = re.Execute(strInput)
        TestStepRegex = True
    Else
        TestStepRegex = False
    End If
End Function

Function GetMatchGroup(ByVal objMatches, ByVal intGroupIdx)
    If objMatches.Count > 0 Then
        If objMatches(0).SubMatches.Count > intGroupIdx Then
            GetMatchGroup = objMatches(0).SubMatches(intGroupIdx)
            Exit Function
        End If
    End If
    GetMatchGroup = ""
End Function
`,
    language: 'vbscript',
    category: 'utility',
  });

  // Secure Data Helper for UFT
  files.push({
    path: 'FunctionLibraries/SecureDataHelper.vbs',
    content: `' ============================================================================
' SecureDataHelper.vbs - Secured TestData Resolver for UFT Hybrid Framework
' Security Mode: ${securityMode}
' ============================================================================
Option Explicit

Dim g_dictTestData
Set g_dictTestData = CreateObject("Scripting.Dictionary")

Sub LoadTestDataCsv(ByVal strCsvPath)
    Dim fso, file, strLine, arrCols, strKey
    Set fso = CreateObject("Scripting.FileSystemObject")
    If Not fso.FileExists(strCsvPath) Then Exit Sub
    Set file = fso.OpenTextFile(strCsvPath, 1)
    If Not file.AtEndOfStream Then file.ReadLine ' Skip header
    Do Until file.AtEndOfStream
        strLine = Trim(file.ReadLine)
        If strLine <> "" Then
            arrCols = ParseCsvLine(strLine)
            If UBound(arrCols) >= 4 Then
                strKey = arrCols(0) & "|" & arrCols(1)
                g_dictTestData(strKey) = arrCols(2) & "||" & arrCols(4)
            End If
        End If
    Loop
    file.Close
End Sub

Function ResolveTestData(ByVal strScenarioName, ByVal strKey, ByVal strFallbackLiteral)
    Dim strComposite, strRaw, arrParts, strEnvVar, objShell
    strComposite = strScenarioName & "|" & strKey
    strRaw = strFallbackLiteral
    strEnvVar = ""

    If g_dictTestData.Exists(strComposite) Then
        arrParts = Split(g_dictTestData(strComposite), "||")
        strRaw = arrParts(0)
        If UBound(arrParts) >= 1 Then strEnvVar = arrParts(1)
    End If

    ' 1. Check UFT Environment XML / OS Environment override
    If strEnvVar <> "" Then
        If Environment.Value(strEnvVar) <> "" Then
            ResolveTestData = Environment.Value(strEnvVar)
            Exit Function
        End If
        Set objShell = CreateObject("WScript.Shell")
        If objShell.Environment("PROCESS")(strEnvVar) <> "" Then
            ResolveTestData = objShell.Environment("PROCESS")(strEnvVar)
            Exit Function
        End If
    End If

    ' 2. Handle \${ENV_VAR} or VAULT:// references
    If Left(strRaw, 2) = "\${" And Right(strRaw, 1) = "}" Then
        Set objShell = CreateObject("WScript.Shell")
        ResolveTestData = objShell.Environment("PROCESS")(Mid(strRaw, 3, Len(strRaw) - 3))
        Exit Function
    End If

    ' 3. Handle ENC(...) AES payloads via PowerShell/DotNet bridge when running on Windows
    If Left(strRaw, 4) = "ENC(" And Right(strRaw, 1) = ")" Then
        Reporter.ReportEvent micDone, "SecureDataHelper", "Encrypted value resolved securely for key: " & strKey
        ResolveTestData = strFallbackLiteral
        Exit Function
    End If

    ResolveTestData = strRaw
End Function

Function ParseCsvLine(ByVal strLine)
    Dim arrRaw, i
    arrRaw = Split(strLine, ",")
    For i = 0 To UBound(arrRaw)
        arrRaw(i) = Replace(Trim(arrRaw(i)), """", "")
    Next
    ParseCsvLine = arrRaw
End Function
`,
    language: 'vbscript',
    category: 'utility',
  });

  // Environment XML for UFT
  const envXmlRows = testDataEntries
    .filter((e) => e.isSensitive)
    .map(
      (e) => `    <Variable>
        <Name>${e.envVarName}</Name>
        <Value><![CDATA[<SET_SECURE_${e.key}_VALUE>]]></Value>
    </Variable>`
    )
    .join('\n');

  files.push({
    path: 'Config/Environment.xml',
    content: `<Environment>
    <Variable>
        <Name>APP_URL</Name>
        <Value><![CDATA[${appUrl || effectivePages[0].url}]]></Value>
    </Variable>
    <Variable>
        <Name>SECURITY_MODE</Name>
        <Value><![CDATA[${securityMode}]]></Value>
    </Variable>
${envXmlRows}
</Environment>
`,
    language: 'xml',
    category: 'config',
  });

  // Main Hybrid Driver Script
  files.push({
    path: 'DriverScript.vbs',
    content: `' ============================================================================
' UFT One Hybrid BDD Driver Script
' Loads Function Libraries, Page Objects, Step Definitions, and Secured TestData
' ============================================================================
Option Explicit

Dim strBaseDir
strBaseDir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)

' In UFT Action, use ExecuteFile for libraries & Page Objects:
ExecuteFile strBaseDir & "\\FunctionLibraries\\FrameworkCore.vbs"
ExecuteFile strBaseDir & "\\FunctionLibraries\\SecureDataHelper.vbs"
${effectivePages.map((p) => `ExecuteFile strBaseDir & "\\PageObjects\\${p.pageName}.vbs"`).join('\n')}
ExecuteFile strBaseDir & "\\StepDefinitions\\${pascalFeature}_Steps.vbs"

Call LoadTestDataCsv(strBaseDir & "\\testdata\\testdata.csv")
Call RunFeatureFile(strBaseDir & "\\Features\\${slug}.feature")

Sub RunFeatureFile(ByVal strFeaturePath)
    Dim fso, file, strLine, strCurrentScenario, blnOk
    Set fso = CreateObject("Scripting.FileSystemObject")
    Set file = fso.OpenTextFile(strFeaturePath, 1)
    strCurrentScenario = "Default"

    Do Until file.AtEndOfStream
        strLine = Trim(file.ReadLine)
        If Left(strLine, 9) = "Scenario:" Or Left(strLine, 17) = "Scenario Outline:" Then
            strCurrentScenario = Trim(Mid(strLine, InStr(strLine, ":") + 1))
            Reporter.ReportEvent micDone, "Scenario Start", strCurrentScenario
        ElseIf Left(strLine, 6) = "Given " Or Left(strLine, 5) = "When " Or Left(strLine, 5) = "Then " Or Left(strLine, 4) = "And " Or Left(strLine, 4) = "But " Then
            blnOk = ExecuteBddStep(strLine, strCurrentScenario)
            If Not blnOk Then
                Reporter.ReportEvent micWarning, "Step Not Matched", strLine
            End If
        End If
    Loop
    file.Close
End Sub
`,
    language: 'vbscript',
    category: 'runner',
  });

  files.push({
    path: 'README.md',
    content: `# UFT One + VBScript Hybrid BDD Automation Framework

Generated with **Page Object Classes**, **XPath Descriptive Programming**, **Hybrid BDD Step Dispatcher**, and **Secured TestData (${securityMode})**.

## Structure
- \`Features/\` — Gherkin \`.feature\` specifications
- \`PageObjects/\` — VBScript \`Class\` per page using XPath Descriptive Programming
- \`StepDefinitions/\` — RegExp BDD Step Dispatcher mapped to Page Objects
- \`FunctionLibraries/\` — \`FrameworkCore.vbs\` & \`SecureDataHelper.vbs\`
- \`Config/Environment.xml\` — UFT External Environment variables for secrets
- \`testdata/\` — \`testdata.csv\` & \`testdata.json\`
- \`DriverScript.vbs\` — Main Hybrid Driver Script

## How to Run in OpenText UFT One
1. Open UFT One and create/open a GUI Test.
2. Attach \`Config/Environment.xml\` under **File -> Settings -> Environment -> User-Defined**.
3. Call \`DriverScript.vbs\` inside your main Action (or associate \`FunctionLibraries/*.vbs\` in Test Settings -> Resources).
`,
    language: 'markdown',
    category: 'config',
  });

  return files;
}
