<#
  Sign one MSIX/APPX package with a .pfx certificate.

  SigTool from the SDK cannot be used in a portable toolchain here: its Appx SIP is a
  side-by-side assembly that fails to activate outside a real SDK installation.
  Windows ships the same signer in mssign32.dll, so this script calls
  SignerSignEx2 with APPX_SIP_CLIENT_DATA exactly as Microsoft's C++ sample does:
  https://learn.microsoft.com/windows/win32/appxpkg/how-to-programmatically-sign-a-package

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File sign-appx.ps1 -Package x.msix -Pfx cert.pfx -Password secret
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$Package,
  [Parameter(Mandatory)][string]$Pfx,
  [string]$Password = ''
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class AppxSigner
{
    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_FILE_INFO
    {
        public int cbSize;
        public IntPtr pwszFileName;
        public IntPtr hFile;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_SUBJECT_INFO
    {
        public int cbSize;
        public IntPtr pdwIndex;
        public int dwSubjectChoice;
        public IntPtr pSignerFileInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_CERT_STORE_INFO
    {
        public int cbSize;
        public IntPtr pSigningCert;
        public int dwCertPolicy;
        public IntPtr hCertStore;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_CERT
    {
        public int cbSize;
        public int dwCertChoice;
        public IntPtr pCertStoreInfo;
        public IntPtr hwnd;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_SIGNATURE_INFO
    {
        public int cbSize;
        public int algidHash;
        public int dwAttrChoice;
        public IntPtr pAttrAuthcode;
        public IntPtr psAuthenticated;
        public IntPtr psUnauthenticated;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIGNER_SIGN_EX2_PARAMS
    {
        public int dwFlags;
        public IntPtr pSubjectInfo;
        public IntPtr pSigningCert;
        public IntPtr pSignatureInfo;
        public IntPtr pProviderInfo;
        public int dwTimestampFlags;
        public IntPtr pszAlgorithmOid;
        public IntPtr pwszTimestampURL;
        public IntPtr pCryptAttrs;
        public IntPtr pSipData;
        public IntPtr pSignerContext;
        public IntPtr pCryptoPolicy;
        public IntPtr pReserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct APPX_SIP_CLIENT_DATA
    {
        public IntPtr pSignerParams;
        public IntPtr pAppxSipState;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct CRYPT_DATA_BLOB
    {
        public int cbData;
        public IntPtr pbData;
    }

    const int SIGNER_SUBJECT_FILE = 0x01;
    const int SIGNER_CERT_STORE = 0x02;
    const int SIGNER_CERT_POLICY_CHAIN_NO_ROOT = 0x08;
    const int SIGNER_NO_ATTR = 0x00;
    const int CALG_SHA_256 = 0x0000800c;
    const int X509_ASN_ENCODING_PKCS7 = 0x00010001;

    [DllImport("mssign32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern int SignerSignEx2(
        int dwFlags,
        IntPtr pSubjectInfo,
        IntPtr pSigningCert,
        IntPtr pSignatureInfo,
        IntPtr pProviderInfo,
        int dwTimestampFlags,
        IntPtr pszAlgorithmOid,
        IntPtr pwszTimestampURL,
        IntPtr pCryptAttrs,
        IntPtr pSipData,
        out IntPtr pSignerContext,
        IntPtr pCryptoPolicy,
        IntPtr pReserved);

    [DllImport("crypt32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr PFXImportCertStore(ref CRYPT_DATA_BLOB pfx, string password, int flags);

    [DllImport("crypt32.dll", SetLastError = true)]
    static extern IntPtr CertFindCertificateInStore(IntPtr store, int encoding, int flags, int findType, IntPtr findPara, IntPtr previous);

    [DllImport("crypt32.dll")]
    static extern bool CertFreeCertificateContext(IntPtr cert);

    [DllImport("crypt32.dll")]
    static extern bool CertCloseStore(IntPtr store, int flags);

    static IntPtr Alloc<T>(T value) where T : struct
    {
        IntPtr pointer = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(T)));
        Marshal.StructureToPtr(value, pointer, false);
        return pointer;
    }

    public static int Sign(string packagePath, string pfxPath, string password)
    {
        byte[] pfxBytes = System.IO.File.ReadAllBytes(pfxPath);
        IntPtr pfxBuffer = Marshal.AllocHGlobal(pfxBytes.Length);
        Marshal.Copy(pfxBytes, 0, pfxBuffer, pfxBytes.Length);

        IntPtr store = IntPtr.Zero;
        IntPtr certificate = IntPtr.Zero;
        IntPtr filePath = IntPtr.Zero;
        var allocations = new System.Collections.Generic.List<IntPtr>();

        try
        {
            CRYPT_DATA_BLOB blob = new CRYPT_DATA_BLOB { cbData = pfxBytes.Length, pbData = pfxBuffer };
            store = PFXImportCertStore(ref blob, password, 0);
            if (store == IntPtr.Zero) return unchecked((int)0x80090010); // NTE_BAD_KEY / import failure

            certificate = CertFindCertificateInStore(store, X509_ASN_ENCODING_PKCS7, 0, 0, IntPtr.Zero, IntPtr.Zero);
            if (certificate == IntPtr.Zero) return unchecked((int)0x80090010);

            filePath = Marshal.StringToHGlobalUni(packagePath);

            SIGNER_FILE_INFO fileInfo = new SIGNER_FILE_INFO
            {
                cbSize = Marshal.SizeOf(typeof(SIGNER_FILE_INFO)),
                pwszFileName = filePath,
                hFile = IntPtr.Zero
            };
            IntPtr pFileInfo = Alloc(fileInfo);
            allocations.Add(pFileInfo);

            int signerIndex = 0;
            IntPtr pIndex = Alloc(signerIndex);
            allocations.Add(pIndex);

            SIGNER_SUBJECT_INFO subjectInfo = new SIGNER_SUBJECT_INFO
            {
                cbSize = Marshal.SizeOf(typeof(SIGNER_SUBJECT_INFO)),
                pdwIndex = pIndex,
                dwSubjectChoice = SIGNER_SUBJECT_FILE,
                pSignerFileInfo = pFileInfo
            };
            IntPtr pSubjectInfo = Alloc(subjectInfo);
            allocations.Add(pSubjectInfo);

            SIGNER_CERT_STORE_INFO storeInfo = new SIGNER_CERT_STORE_INFO
            {
                cbSize = Marshal.SizeOf(typeof(SIGNER_CERT_STORE_INFO)),
                pSigningCert = certificate,
                dwCertPolicy = SIGNER_CERT_POLICY_CHAIN_NO_ROOT,
                hCertStore = IntPtr.Zero
            };
            IntPtr pStoreInfo = Alloc(storeInfo);
            allocations.Add(pStoreInfo);

            SIGNER_CERT signerCert = new SIGNER_CERT
            {
                cbSize = Marshal.SizeOf(typeof(SIGNER_CERT)),
                dwCertChoice = SIGNER_CERT_STORE,
                pCertStoreInfo = pStoreInfo,
                hwnd = IntPtr.Zero
            };
            IntPtr pSignerCert = Alloc(signerCert);
            allocations.Add(pSignerCert);

            SIGNER_SIGNATURE_INFO signatureInfo = new SIGNER_SIGNATURE_INFO
            {
                cbSize = Marshal.SizeOf(typeof(SIGNER_SIGNATURE_INFO)),
                algidHash = CALG_SHA_256,
                dwAttrChoice = SIGNER_NO_ATTR,
                pAttrAuthcode = IntPtr.Zero,
                psAuthenticated = IntPtr.Zero,
                psUnauthenticated = IntPtr.Zero
            };
            IntPtr pSignatureInfo = Alloc(signatureInfo);
            allocations.Add(pSignatureInfo);

            // The SIP block is allocated first so the params can point at it.
            APPX_SIP_CLIENT_DATA sipData = new APPX_SIP_CLIENT_DATA
            {
                pSignerParams = IntPtr.Zero,
                pAppxSipState = IntPtr.Zero
            };
            IntPtr pSipData = Alloc(sipData);
            allocations.Add(pSipData);

            SIGNER_SIGN_EX2_PARAMS signerParams = new SIGNER_SIGN_EX2_PARAMS
            {
                dwFlags = 0,
                pSubjectInfo = pSubjectInfo,
                pSigningCert = pSignerCert,
                pSignatureInfo = pSignatureInfo,
                pProviderInfo = IntPtr.Zero,
                dwTimestampFlags = 0,
                pszAlgorithmOid = IntPtr.Zero,
                pwszTimestampURL = IntPtr.Zero,
                pCryptAttrs = IntPtr.Zero,
                pSipData = pSipData,
                pSignerContext = IntPtr.Zero,
                pCryptoPolicy = IntPtr.Zero,
                pReserved = IntPtr.Zero
            };
            IntPtr pSignerParams = Alloc(signerParams);
            allocations.Add(pSignerParams);

            sipData.pSignerParams = pSignerParams;
            Marshal.StructureToPtr(sipData, pSipData, false);

            IntPtr signerContext;
            int hr = SignerSignEx2(
                signerParams.dwFlags,
                pSubjectInfo,
                pSignerCert,
                pSignatureInfo,
                IntPtr.Zero,
                0,
                IntPtr.Zero,
                IntPtr.Zero,
                IntPtr.Zero,
                pSipData,
                out signerContext,
                IntPtr.Zero,
                IntPtr.Zero);

            // Release the SIP state it handed back, if any.
            APPX_SIP_CLIENT_DATA finalSip = (APPX_SIP_CLIENT_DATA)Marshal.PtrToStructure(pSipData, typeof(APPX_SIP_CLIENT_DATA));
            if (finalSip.pAppxSipState != IntPtr.Zero)
            {
                Marshal.Release(finalSip.pAppxSipState);
            }
            return hr;
        }
        finally
        {
            foreach (IntPtr pointer in allocations) Marshal.FreeHGlobal(pointer);
            if (filePath != IntPtr.Zero) Marshal.FreeHGlobal(filePath);
            if (certificate != IntPtr.Zero) CertFreeCertificateContext(certificate);
            if (store != IntPtr.Zero) CertCloseStore(store, 0);
            Marshal.FreeHGlobal(pfxBuffer);
        }
    }
}
'@

$packagePath = (Resolve-Path -LiteralPath $Package).Path
$pfxPath = (Resolve-Path -LiteralPath $Pfx).Path
$hr = [AppxSigner]::Sign($packagePath, $pfxPath, $Password)
if ($hr -ne 0) {
  $code = '0x{0:X8}' -f ($hr -band 0xFFFFFFFF)
  throw "签名失败，HRESULT=$code"
}
Write-Output "signed: $packagePath"
