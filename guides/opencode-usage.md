# OpenCode Go usage limits

[日本語](opencode-usage.ja.md)

By default, iori shows how much of each OpenCode Go allowance (5h, 7d and monthly) you’ve used. To see how much is left, select **Remaining** under **Settings → This device → Display → Usage display**.

To make usage data available, sign in to your account in OpenCode 2.2 or later. Run `/connect`, choose **OpenCode Console**, then **OpenCode Console account**. Connecting with an **OpenCode Go** API key alone does not provide these values.

After you sign in, OpenCode adds **Personal / OpenCode** models (`opencode/*`). These use your OpenCode Console pay-as-you-go or free allowance, not your OpenCode Go subscription. To use the OpenCode Go allowance, keep choosing **OpenCode Go** models (`opencode-go/*`).

## Share limits with Pi and omp

By default, `opencode-go/*` models in Pi and omp use OpenCode Go usage data from the same Host. Install OpenCode on that Host and sign in as described above to retrieve the data. iori omits values it can’t retrieve.

In **AI Agents**, open **OpenCode** and set a limit for **OpenCode Go** under **Concurrency limit**. This caps the total number of delegated child Agents using that allowance across CLIs. Orchestrators and tabs you open yourself don’t count toward this limit.
