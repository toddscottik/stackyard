using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32.SafeHandles;

public static class WindowsTestProcess
{
    private const uint LuaToken = 0x4;
    private const int TokenElevation = 20;
    private const uint UseStdHandles = 0x100;
    private const uint NoWindow = 0x08000000;
    private const uint SameAccess = 0x2;
    private const uint Infinite = 0xffffffff;

    [StructLayout(LayoutKind.Sequential)]
    private struct StartupInfo
    {
        public uint Size;
        public IntPtr Reserved, Desktop, Title;
        public uint X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public ushort ShowWindow, ReservedSize;
        public IntPtr ReservedData, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool CreateRestrictedToken(
        SafeAccessTokenHandle source, uint flags, uint disabledSidCount, IntPtr disabledSids,
        uint deletedPrivilegeCount, IntPtr deletedPrivileges, uint restrictedSidCount,
        IntPtr restrictedSids, out SafeAccessTokenHandle result);

    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool GetTokenInformation(
        SafeAccessTokenHandle token, int informationClass, out uint value, uint length,
        out uint returnLength);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessAsUser(
        SafeAccessTokenHandle token, string app, StringBuilder commandLine,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags,
        IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo process);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool DuplicateHandle(
        IntPtr sourceProcess, SafeFileHandle source, IntPtr targetProcess, out SafeFileHandle target,
        uint access, bool inherit, uint options);

    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(SafeProcessHandle process, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(SafeProcessHandle process, out int exitCode);

    public static int Run(
        string executable, string[] arguments, string directory, string stdoutPath, string stderrPath)
    {
        // Keep the runner's user and environment so the test can access its fixtures.
        // A LUA token gives it standard-user rights even when UAC supplies no linked token.
        using (var identity = WindowsIdentity.GetCurrent(TokenAccessLevels.MaximumAllowed))
        {
            if (!CreateRestrictedToken(identity.AccessToken, LuaToken, 0, IntPtr.Zero,
                0, IntPtr.Zero, 0, IntPtr.Zero, out var token))
                throw LastError("CreateRestrictedToken");

            using (token)
            {
                if (!GetTokenInformation(token, TokenElevation, out var elevated, sizeof(uint), out _))
                    throw LastError("GetTokenInformation");
                if (elevated != 0)
                    throw new InvalidOperationException("The Windows CI test token is still elevated.");

                return StartAndWait(token, executable, arguments, directory, stdoutPath, stderrPath);
            }
        }
    }

    private static int StartAndWait(
        SafeAccessTokenHandle token, string executable, string[] arguments, string directory,
        string stdoutPath, string stderrPath)
    {
        using (var stdin = File.OpenRead(@"\\.\NUL"))
        using (var stdout = OpenOutput(stdoutPath))
        using (var stderr = OpenOutput(stderrPath))
        using (var input = InheritableHandle(stdin.SafeFileHandle))
        using (var output = InheritableHandle(stdout.SafeFileHandle))
        using (var error = InheritableHandle(stderr.SafeFileHandle))
        {
            var startup = new StartupInfo
            {
                Size = (uint)Marshal.SizeOf<StartupInfo>(),
                Flags = UseStdHandles,
                Input = input.DangerousGetHandle(),
                Output = output.DangerousGetHandle(),
                Error = error.DangerousGetHandle()
            };
            var commandLine = new StringBuilder();
            AppendArgument(commandLine, executable);
            foreach (var argument in arguments)
            {
                commandLine.Append(' ');
                AppendArgument(commandLine, argument);
            }
            if (!CreateProcessAsUser(token, executable, commandLine, IntPtr.Zero, IntPtr.Zero,
                true, NoWindow, IntPtr.Zero, directory, ref startup, out var child))
                throw LastError("CreateProcessAsUser");

            CloseHandle(child.Thread);
            using (var process = new SafeProcessHandle(child.Process, true))
            {
                if (WaitForSingleObject(process, Infinite) != 0)
                    throw LastError("WaitForSingleObject");
                if (!GetExitCodeProcess(process, out var exitCode))
                    throw LastError("GetExitCodeProcess");
                return exitCode;
            }
        }
    }

    private static FileStream OpenOutput(string path)
    {
        return new FileStream(path, FileMode.Truncate, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete);
    }

    private static void AppendArgument(StringBuilder commandLine, string argument)
    {
        // Windows treats backslashes before a quote specially, including the closing quote.
        commandLine.Append('"');
        var backslashes = 0;
        foreach (var character in argument)
        {
            if (character == '\\')
            {
                backslashes++;
                continue;
            }

            var count = character == '"' ? 2 * backslashes + 1 : backslashes;
            commandLine.Append('\\', count).Append(character);
            backslashes = 0;
        }
        commandLine.Append('\\', 2 * backslashes).Append('"');
    }

    private static SafeFileHandle InheritableHandle(SafeFileHandle handle)
    {
        var process = GetCurrentProcess();
        if (!DuplicateHandle(process, handle, process, out var copy, 0, true, SameAccess))
            throw LastError("DuplicateHandle");
        return copy;
    }

    private static Win32Exception LastError(string operation)
    {
        var error = new Win32Exception(Marshal.GetLastWin32Error());
        return new Win32Exception(error.NativeErrorCode, operation + ": " + error.Message);
    }
}
