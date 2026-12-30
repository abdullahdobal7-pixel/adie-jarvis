@rem ##########################################################################
@rem
@rem  Gradle startup script for Windows.
@rem  If gradle\wrapper\gradle-wrapper.jar is missing locally, run:
@rem    gradle wrapper --gradle-version 8.9
@rem
@rem ##########################################################################

@if "%DEBUG%"=="" @echo off
setlocal

set DIRNAME=%~dp0
if "%DIRNAME%"=="" set DIRNAME=.
set APP_HOME=%DIRNAME%
set CLASSPATH=%APP_HOME%gradle\wrapper\gradle-wrapper.jar

if not exist "%CLASSPATH%" (
    echo gradle\wrapper\gradle-wrapper.jar is missing. 1>&2
    echo Run "gradle wrapper --gradle-version 8.9" inside android\ or build via Android Studio / GitHub Actions. 1>&2
    exit /b 1
)

if defined JAVA_HOME (
    set JAVA_EXE=%JAVA_HOME%\bin\java.exe
) else (
    set JAVA_EXE=java.exe
)

"%JAVA_EXE%" %DEFAULT_JVM_OPTS% %JAVA_OPTS% %GRADLE_OPTS% "-Dorg.gradle.appname=gradlew.bat" -classpath "%CLASSPATH%" org.gradle.wrapper.GradleWrapperMain %*
endlocal
