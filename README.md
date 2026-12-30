# Impossible Cube Challenges List

Setup takes about 10 minutes. You need free accounts on GitHub, Neon and Render.

## 1. Make the database (Neon)

1. Go to https://neon.com and log in.
2. Click **New Project**, name it `cube-list`, and create it.
3. On the project page, click **Connect**.
4. Copy the whole connection string. It starts with `postgresql://`.
   If the password shows as stars, click **Show password** before copying.

Keep this string private. Anyone who has it can change your data, so never put it in GitHub.

## 2. Put the files on GitHub

1. Unzip the download and open the `ImpossibleCubeChallengesList` folder.
2. On https://github.com click **+**, then **New repository**. Name it `cube-list` and create it.
3. Click **uploading an existing file**.
4. Select every file **inside** the folder and drag them in. Don't drag the folder itself:
   `package.json` has to be at the top of the repository.
5. Click **Commit changes**.

## 3. Put it online (Render)

1. Go to https://render.com and log in with GitHub.
2. Click **New**, then **Web Service**, and choose your `cube-list` repository.
3. Fill in:
   - Language: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance Type: **Free**
4. Under **Environment Variables**, add these:
   - `DATABASE_URL`: paste the Neon connection string.
   - `ADMIN_SETUP_CODE`: make up a secret code. This stops anyone else from claiming `hcv` before you.
     (You can leave this one out, but then the first person to sign up as `hcv` becomes the admin.)
5. Click **Deploy** and wait until it says **Live**. Your address is at the top of the page.

## 4. Claim the hcv account

1. Open your site, click **Log in**, then **Sign up**.
2. Type `hcv` as the username. The setup code box appears. Enter your code and pick a password.
3. The **Admin Panel** tab shows up. Rules and links are edited on the Rules and Other Links tabs.

## Good to know

- On Render's free plan the site falls asleep after about 15 minutes without visitors.
  The next visit can take up to a minute to load. Nothing is lost.
- To update the site, upload the changed files to the same repository. Render redeploys by itself,
  and your levels and accounts stay, because they live in Neon.
- Days start at midnight New York time. To change that, add `TIME_ZONE` in Render,
  for example `Europe/London`.

## If something goes wrong

- **"The database is not connected yet"**: `DATABASE_URL` is missing in Render under Environment.
- **"Could not reach its database"**: copy the connection string from Neon again and replace the value.
- **Render can't find package.json**: the files are inside a folder on GitHub. Move them to the top.
- **Forgot the hcv password**: in Neon, open **SQL Editor** and run the line below. Then sign up as `hcv` again.

      UPDATE icl_users SET username='old_hcv', username_key='old_hcv', role='member' WHERE username_key='hcv';
