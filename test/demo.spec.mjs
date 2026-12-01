import { test, expect } from '@playwright/test';

async function signup(page,name,email,button) {
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill('test-only-long-passphrase');
  await page.getByRole('button',{name:button}).click();
}

test('isolated invitation, live coordinator refresh, board and filtering',async({page,browser,baseURL})=>{
  const failures=[];
  page.on('pageerror',e=>failures.push(e.message));
  await page.goto('/');
  await signup(page,'Demo Admin','admin@example.org','Create administrator');
  await expect(page.getByRole('heading',{name:'Dashboard'})).toBeVisible();
  await expect(page.getByText('Live',{exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Directory'}).click();
  await page.getByRole('button',{name:'Invite member'}).click();
  await page.getByLabel('Workspace role').selectOption('COORD');
  await page.getByRole('button',{name:'Generate link'}).click();
  const url=await page.getByLabel('Single-use invitation link').inputValue();
  await expect(page.getByRole('link',{name:'Open in new tab'})).toHaveAttribute('href',url);

  const isolated=await browser.newContext({baseURL,acceptDownloads:true});
  const coordinator=await isolated.newPage();
  coordinator.on('pageerror',e=>failures.push(e.message));
  await coordinator.goto(url);
  await expect(coordinator.getByRole('heading',{name:'Accept your invitation'})).toBeVisible();
  await signup(coordinator,'Demo Coordinator','coord@example.org','Join workspace');
  await expect(coordinator).toHaveURL(/\/coordinator$/);
  await expect(coordinator.getByText('Live',{exact:true})).toBeVisible();
  await expect(coordinator.getByRole('button',{name:'Create ticket'})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Directory',exact:true})).toBeVisible();
  await expect(page.getByRole('cell',{name:'Demo Coordinator'})).toBeVisible();

  const used=await isolated.newPage();
  await used.goto(url);
  await expect(used.getByRole('alert')).toContainText('already used');
  await used.close();

  await page.getByRole('link',{name:'Sprints'}).click();
  await page.getByRole('button',{name:'Create sprint'}).click();
  await page.getByLabel('Sprint name').fill('Sprint 0');
  await page.getByLabel('Goal').fill('Demo the sprint board');
  await page.getByLabel('Planned start').fill('2026-11-30');
  await page.getByLabel('Planned end').fill('2026-12-07');
  await page.getByLabel('Capacity (hours)').fill('40');
  await page.getByRole('dialog').getByRole('button',{name:'Create sprint'}).click();
  await page.getByRole('button',{name:'Start sprint'}).click();
  await expect(coordinator.getByRole('heading',{name:'Sprint 0'})).toBeVisible();
  await page.getByRole('link',{name:'Board',exact:true}).click();
  await page.getByRole('button',{name:'Create ticket'}).click();
  await page.getByLabel('Summary').fill('Build demo dashboard');
  await page.getByLabel('Estimated hours').fill('12');
  await page.getByRole('dialog').getByRole('combobox',{name:'Sprint',exact:true}).selectOption({label:'Sprint 0'});
  await page.getByRole('dialog').getByRole('button',{name:'Create ticket'}).click();
  await expect(page.getByRole('heading',{name:'Build demo dashboard'})).toBeVisible();
  await page.getByRole('button',{name:'Move to In progress'}).click();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await expect(coordinator.getByRole('img',{name:/In progress 1/})).toBeVisible();
  await expect(coordinator.getByRole('progressbar',{name:'Planned effort'})).toHaveAttribute('value','12');
  await coordinator.getByRole('link',{name:'Ticket explorer'}).click();
  await coordinator.getByLabel('Search tickets').fill('demo dashboard');
  await coordinator.getByRole('button',{name:/Build demo dashboard/}).click();
  await expect(coordinator.getByRole('dialog')).toBeVisible();
  await expect(coordinator.getByRole('button',{name:'Edit ticket'})).toHaveCount(0);
  await coordinator.getByRole('button',{name:'Close',exact:true}).click();
  await coordinator.getByRole('link',{name:'Audit & reports'}).click();
  await coordinator.getByLabel('Action code').fill('TICKET_CREATED');
  await coordinator.getByRole('button',{name:'Apply filters'}).click();
  await expect(coordinator.getByRole('cell',{name:'TICKET_CREATED'})).toBeVisible();
  const downloadPromise=coordinator.waitForEvent('download');
  await coordinator.getByRole('button',{name:'Download PDF'}).click();
  expect((await downloadPromise).suggestedFilename()).toBe('agileflow-audit.pdf');

  await page.goto('/coordinator');
  await expect(page.getByRole('heading',{name:'Coordinator access required'})).toBeVisible();
  expect(failures).toEqual([]);
  await isolated.close();
});
